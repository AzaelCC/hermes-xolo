import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { DataError } from '@xolo/data'
import { HermesError } from '@xolo/hermes-client/host'
import { useEffect, type ReactElement } from 'react'
import { Dimensions, Platform, Text, View } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import SessionRoute from '../../app/sessions/[hostId]/[sessionId]'
import HostSessionsLayout from '../../app/sessions/[hostId]/_layout'
import SessionsRoute from '../../app/sessions/[hostId]/index'
import { ThemeProvider } from '../design/theme'
import { StoresProvider } from '../state/provider'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import type { TranscriptDomProps } from '../transcript/dom/transcript-dom'
import { useFeed } from '../transcript/dom/use-feed'
import type { TranscriptFeed } from '../transcript/feed'
import { SessionScreen } from './session'
import { SessionsScreen, SessionsSidebar } from './sessions'

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), dismissTo: vi.fn() },
  sessionId: undefined as string | undefined,
  /** Something is pushed over the sessions. */
  covered: false
}))

const bridge = vi.hoisted(() => ({
  deliver: vi.fn<(feed: TranscriptFeed) => void>(),
  /** What the document calls once its first rows are on screen; a test says when. */
  firstPaint: undefined as (() => Promise<void>) | undefined
}))

// The native screen tests exercise the feed sent to the WebView. The real DOM layout is
// exercised in Electron, since React Native's test renderer cannot lay out HTML.
vi.mock('../transcript/dom/transcript-dom', () => ({
  default: function StubTranscript({ feed, requestReset, firstPaint }: TranscriptDomProps) {
    bridge.firstPaint = firstPaint
    useEffect(() => { bridge.deliver(feed) }, [feed])
    const { items } = useFeed(feed, requestReset)
    return (
      <View>
        {items.map(item => item.kind === 'turn' ? (
          <View key={item.id}>
            {item.parts.map(part => part.kind === 'text' && <Text key={part.id}>{part.text}</Text>)}
            {item.state === 'running' && <Text>Replying…</Text>}
          </View>
        ) : <Text key={item.id}>{item.text}</Text>)}
      </View>
    )
  }
}))

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }))

vi.mock('expo-router', () => ({
  Stack: () => (
    <>
      <View style={{ display: navigation.sessionId ? 'none' : 'flex' }}><SessionsRoute /></View>
      {navigation.sessionId && <SessionRoute />}
    </>
  ),
  useRouter: () => navigation.router,
  useIsFocused: () => !navigation.covered,
  useLocalSearchParams: () => ({ hostId: testHost.id, sessionId: navigation.sessionId }),
  useNavigation: () => ({
    isFocused: () => true,
    getState: () => ({
      index: 0,
      routes: [{ state: { index: 0, routes: [navigation.sessionId
        ? { name: '[sessionId]', params: { sessionId: navigation.sessionId } }
        : { name: 'index' }] } }]
    })
  })
}))

const originalDimensions = { window: Dimensions.get('window'), screen: Dimensions.get('screen') }
const originalPlatform = Platform.OS

afterEach(async () => {
  Object.assign(Platform, { OS: originalPlatform })
  await act(() => Dimensions.set(originalDimensions))
  navigation.sessionId = undefined
  navigation.covered = false
  bridge.firstPaint = undefined
  vi.clearAllMocks()
})

function setWidth(width: number) {
  Dimensions.set({ ...originalDimensions, window: { ...originalDimensions.window, width } })
}

async function renderPage(
  ui: ReactElement,
  fake: ReturnType<typeof fakeAppApi>,
  platform: ReturnType<typeof fakePlatform>
) {
  return render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider>
        <StoresProvider api={fake.api} platform={platform.platform}>{children}</StoresProvider>
      </ThemeProvider>
    )
  })
}

async function mount(ui: ReactElement) {
  const fake = fakeAppApi()
  const platform = fakePlatform()
  const view = await renderPage(ui, fake, platform)
  return { ...fake, platform, view }
}

/** Drafts kept per host and session, so a test can watch what the composer stores. */
function storeDrafts(api: ReturnType<typeof fakeAppApi>['api']) {
  const saved = new Map<string, string>()
  const key = (hostId: string, sessionId: string) => `${hostId}/${sessionId}`
  api.drafts.get.mockImplementation(async (hostId, sessionId) => saved.get(key(hostId, sessionId)))
  api.drafts.set.mockImplementation(async (hostId, sessionId, text) => {
    if (text === '') saved.delete(key(hostId, sessionId))
    else saved.set(key(hostId, sessionId), text)
  })
  api.drafts.delete.mockImplementation(async (hostId, sessionId) => { saved.delete(key(hostId, sessionId)) })
  return saved
}

const answerSession = (gateway: ReturnType<ReturnType<typeof fakePlatform>['latest']>) => {
  gateway.answer('session.resume', ({ session_id }) => ({
    session_id: `run-${String(session_id)}`, stored_session_id: session_id, running: false, messages: []
  }))
}

const button = (name: string) => screen.getByRole('button', { name })

/** Lets the promise chains of a fake request settle under fake timers. */
async function flushPromises(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
  })
}

it('lists the sessions, creates one and offers sign-in when the connection needs it', async () => {
  const onOpen = vi.fn()
  const onSignIn = vi.fn()
  const { platform } = await mount(
    <SessionsScreen focused host={testHost} onOpen={onOpen} onSignIn={onSignIn} onEditHost={vi.fn()} onBack={vi.fn()} />
  )
  const fake = platform.latest()
  expect(screen.getByText('Connecting…')).toBeOnTheScreen()
  expect(button('New session')).toBeDisabled()

  fake.answer('session.list', () => ({ sessions: [{ id: 'stored-1', title: 'Counting', preview: 'One, two' }, { id: 'stored-2' }] }))
  fake.answer('session.create', () => ({ session_id: 'run-3', stored_session_id: 'stored-3', messages: [] }))
  await act(() => fake.open())
  expect(await screen.findByText('One, two')).toBeOnTheScreen()
  expect(screen.queryByText('Connecting…')).toBeNull()
  expect(button('Counting, One, two')).toBeOnTheScreen()
  await fireEvent.press(button('Untitled session'))
  expect(onOpen).toHaveBeenLastCalledWith('stored-2')
  await fireEvent.press(button('New session'))
  await vi.waitFor(() => expect(onOpen).toHaveBeenLastCalledWith('stored-3'))

  await act(() => fake.setState({ kind: 'signInRequired' }))
  await fireEvent.press(button('Sign in'))
  expect(onSignIn).toHaveBeenCalledOnce()
})

const storedFeed = ({ scope, cursor }: Record<string, unknown>) => {
  if (scope !== 'stored') return { scope: 'live', sessions: [] }
  const from = cursor === undefined ? 0 : 50
  return {
    scope,
    sessions: Array.from({ length: from ? 20 : 50 }, (_, index) => ({
      id: `s${from + index}`, title: `Session ${from + index}`, last_active_at: 10_000 - from - index
    })),
    next_cursor: from ? null : 'more'
  }
}

/** Scrolls the list so the row of `key` is the last on screen. */
async function scrollTo(key: string) {
  let node = screen.getByRole('header', { name: 'Earlier' }).parent
  while (node && !node.props.onViewableItemsChanged) node = node.parent
  await act(() => node?.props.onViewableItemsChanged({ viewableItems: [{ item: { key, id: key, row: {}, session: {} } }], changed: [] }))
}

it.each([
  ['the phone list', SessionsScreen],
  ['the sidebar', SessionsSidebar]
])('pages %s as it scrolls, with Retry after a failed page', async (_name, List) => {
  const { platform } = await mount(
    <List focused host={testHost} onOpen={vi.fn()} onSignIn={vi.fn()} onEditHost={vi.fn()} onBack={vi.fn()} />
  )
  const fake = platform.latest()
  expect(screen.getByLabelText('Loading sessions…')).toBeOnTheScreen()
  const page = Promise.withResolvers<unknown>()
  fake.answer('session.list', params => params.cursor ? page.promise : storedFeed(params))
  await act(() => fake.open())
  expect(await screen.findByRole('button', { name: /^Session 0,/ })).toBeOnTheScreen()

  await scrollTo('s45')
  // The end of a long list is drawn only as it comes into view.
  expect(fake.request).toHaveBeenCalledWith('session.list', expect.objectContaining({ cursor: 'more' }))
  await act(() => page.reject(new Error('refused')))
  const failure = await screen.findByText('Couldn’t load more sessions.')
  expect(failure).toBeOnTheScreen()

  fake.answer('session.list', storedFeed)
  await fireEvent.press(button('Retry'))
  expect(screen.queryByText('Couldn’t load more sessions.')).toBeNull()
})

it('says a header value is missing on the sessions screen and offers Edit host', async () => {
  const fake = fakeAppApi()
  fake.host.authState.mockRejectedValueOnce(new DataError('missingSecret'))
  const onEditHost = vi.fn()
  const platform = fakePlatform()
  const ui = (host: typeof testHost) => (
    <ThemeProvider>
      <StoresProvider api={fake.api} platform={platform.platform}>
        <SessionsScreen focused host={host} onOpen={vi.fn()} onSignIn={vi.fn()} onEditHost={onEditHost} onBack={vi.fn()} />
      </StoresProvider>
    </ThemeProvider>
  )
  const view = await render(ui(testHost))
  const connection = platform.latest()

  expect(await screen.findByText(/A custom header value for this host is missing/)).toBeOnTheScreen()
  expect(screen.queryByLabelText('Loading sessions…')).toBeNull()
  await fireEvent.press(button('Edit host'))
  expect(onEditHost).toHaveBeenCalledOnce()

  // The edit replaced the summary with a host that has its value again: the notice goes, and the
  // connection dials at once instead of waiting out its retry delay.
  await view.rerender(ui({ ...testHost, headerNames: ['CF-Access-Client-Secret'] }))
  await vi.waitFor(() => expect(connection.gateway.wake).toHaveBeenCalledOnce())
  expect(screen.queryByText(/A custom header value for this host is missing/)).toBeNull()
})

it('streams the reply, sends a message and shows a declined approval', async () => {
  const { platform } = await mount(
    <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />
  )
  const fake = platform.latest()
  fake.answer('session.resume', () => ({
    session_id: 'run-1', stored_session_id: 'stored-1', running: false, info: { title: 'Counting' },
    messages: [{ role: 'user', text: 'Count.' }, { role: 'assistant', text: 'One.' }]
  }))
  fake.answer('prompt.submit', () => ({ admission_id: 'a1' }))
  fake.answer('approval.respond', () => ({ status: 'resolved' }))
  expect(screen.getByLabelText('Loading session…')).toBeOnTheScreen()
  await act(() => fake.open())
  expect(await screen.findByText('Counting')).toBeOnTheScreen()
  expect(await screen.findByText('One.')).toBeOnTheScreen()

  await fireEvent.changeText(screen.getByLabelText('Message'), 'Again.')
  await fireEvent.press(button('Send'))
  await screen.findByText('Again.')
  expect(fake.request).toHaveBeenCalledWith('prompt.submit', { session_id: 'run-1', text: 'Again.', submission_id: 'id-1' })
  expect(screen.getByLabelText('Message').props.value).toBe('')

  await act(() => fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't' } }))
  expect(await screen.findByText('Replying…')).toBeOnTheScreen()
  bridge.deliver.mockClear()
  await act(() => {
    fake.emit({ type: 'message.delta', session_id: 'run-1', payload: { text: 'T', turn_id: 't', segment: 0, offset: 0 } })
    fake.emit({ type: 'message.delta', session_id: 'run-1', payload: { text: 'wo', turn_id: 't', segment: 0, offset: 1 } })
  })
  expect(await screen.findByText('Two')).toBeOnTheScreen()
  expect(bridge.deliver).toHaveBeenCalledExactlyOnceWith({
    seq: expect.any(Number),
    upsert: [expect.objectContaining({ kind: 'turn', parts: [expect.objectContaining({ text: 'Two' })] })]
  })
  await act(() => fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'Two.', status: 'complete' } }))
  expect(await screen.findByText('Two.')).toBeOnTheScreen()
  expect(screen.queryByText('Replying…')).toBeNull()

  await act(() => fake.emit({ type: 'approval.request', session_id: 'run-1', payload: { prompt_id: 'p', execution_generation: 1 } }))
  expect(screen.getByText(/can’t answer approvals yet/)).toBeOnTheScreen()

  await act(() => fake.drop())
  expect(screen.getByText('Can’t reach Test host. Retrying in 1\u00A0s.', { includeHiddenElements: true })).toBeOnTheScreen()
  await fireEvent.press(button('Retry now'))
  expect(fake.gateway.wake).toHaveBeenCalledOnce()
  await fireEvent.changeText(screen.getByLabelText('Message'), 'Offline.')
  expect(button('Send')).toBeDisabled()
  expect(button('Send')).toHaveProp('accessibilityHint', 'Can’t reach Test host. Retrying in 1\u00A0s.')
})

it('brings the activity bar back after a reconnect to a running turn, with the host’s time', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    vi.setSystemTime(new Date(2026, 11, 12, 12, 0, 0))
    const { platform } = await mount(
      <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />
    )
    const fake = platform.latest()
    const messages = [{ role: 'user', text: 'Run the benchmark.' }]
    let running = false
    // The host started the turn 34 s ago; this device never saw its message.start.
    const startedAt = Date.now() / 1000 - 34
    fake.answer('session.resume', () => ({
      session_id: 'run-1', stored_session_id: 'stored-1', messages, running,
      ...(running ? { turn_started_at: startedAt } : {})
    }))
    await act(() => fake.open())
    await flushPromises()
    expect(screen.queryByRole('status', { name: 'Working' })).toBeNull()

    running = true
    await act(() => fake.drop())
    await act(() => fake.open())
    await act(() => fake.resync(['run-1']))
    await flushPromises()
    expect(screen.getByRole('status', { name: 'Working' })).toBeOnTheScreen()
    expect(screen.getByText('34 s', { includeHiddenElements: true })).toBeOnTheScreen()
    await act(() => { vi.advanceTimersByTime(1_000) })
    expect(screen.getByText('35 s', { includeHiddenElements: true })).toBeOnTheScreen()

    await act(() => fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'Done.', status: 'complete' } }))
    await act(() => { vi.advanceTimersByTime(1_000) })
    expect(screen.queryByRole('status', { name: 'Working' })).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

const placeholder = () => screen.queryByLabelText('Loading session…')

const oneMessage = () => ({
  session_id: 'run-1', stored_session_id: 'stored-1', running: false,
  messages: [{ role: 'assistant', text: 'One.' }]
})

async function mountSession(answer: () => unknown = oneMessage) {
  const mounted = await mount(<SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} />)
  const fake = mounted.platform.latest()
  fake.answer('session.resume', answer)
  return { ...mounted, fake }
}

it('keeps placeholders over the transcript until its first paint, and not after a reconnect', async () => {
  const { fake } = await mountSession()
  expect(placeholder()).toBeOnTheScreen()
  await act(() => fake.open())
  // Loaded, but the document has not drawn yet: the placeholders are still there, over it.
  expect(await screen.findByText('One.')).toBeOnTheScreen()
  expect(placeholder()).toBeOnTheScreen()

  await act(() => bridge.firstPaint!())
  await vi.waitFor(() => expect(placeholder()).toBeNull())

  await act(() => fake.drop())
  expect(placeholder()).toBeNull()
  await act(() => fake.open())
  expect(screen.getByText('One.')).toBeOnTheScreen()
  expect(placeholder()).toBeNull()
})

it('takes the placeholders away for an empty session, and keeps them away when it fills', async () => {
  const { fake } = await mountSession(() => ({
    session_id: 'run-1', stored_session_id: 'stored-1', running: false, messages: []
  }))
  fake.answer('prompt.submit', () => ({ admission_id: 'a1' }))
  await act(() => fake.open())
  expect(await screen.findByText('No messages yet.')).toBeOnTheScreen()
  await vi.waitFor(() => expect(placeholder()).toBeNull())

  await fireEvent.changeText(screen.getByLabelText('Message'), 'First.')
  await fireEvent.press(button('Send'))
  expect(await screen.findByText('First.')).toBeOnTheScreen()
  expect(screen.queryByText('No messages yet.')).toBeNull()
  expect(placeholder()).toBeNull()
})

it('takes the placeholders away when the session fails to load, and shows them again on Retry', async () => {
  const { fake } = await mountSession(() => { throw new Error('refused') })
  await act(() => fake.open())
  expect(await screen.findByText('Xolo could not load this session.')).toBeOnTheScreen()
  await vi.waitFor(() => expect(placeholder()).toBeNull())

  const answer = Promise.withResolvers<unknown>()
  fake.answer('session.resume', () => answer.promise)
  await fireEvent.press(button('Retry'))
  expect(placeholder()).toBeOnTheScreen()
})

it('shows the transcript anyway when its first paint is never reported', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    const { fake } = await mountSession()
    await act(() => fake.open())
    await flushPromises()
    await act(() => { vi.advanceTimersByTime(2_999) })
    expect(placeholder()).toBeOnTheScreen()
    await act(() => { vi.advanceTimersByTime(1) })
    // The fade's own frames.
    await act(() => { vi.advanceTimersByTime(200) })
    await vi.waitFor(() => expect(placeholder()).toBeNull())
  } finally {
    vi.useRealTimers()
  }
})

it('has the bar and the placeholders together on a running session, the bar under the placeholders', async () => {
  const { fake } = await mountSession(() => ({ ...oneMessage(), running: true }))
  await act(() => fake.open())
  expect(await screen.findByText('One.')).toBeOnTheScreen()
  expect(placeholder()).toBeOnTheScreen()
  expect(screen.getByRole('status', { name: 'Working' })).toBeOnTheScreen()
  // Drawn later, so on top: the bar is revealed with the transcript, not over its stand-in.
  const tree = JSON.stringify(screen.toJSON())
  expect(tree.indexOf('activity-bar')).toBeGreaterThan(-1)
  expect(tree.indexOf('activity-bar')).toBeLessThan(tree.indexOf('Loading session…'))

  await act(() => bridge.firstPaint!())
  await vi.waitFor(() => expect(placeholder()).toBeNull())
  expect(screen.getByRole('status', { name: 'Working' })).toBeOnTheScreen()
})

it('waits a second before a first connection says it is connecting', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    vi.setSystemTime(new Date(2026, 11, 12, 12, 0, 0))
    const { platform } = await mount(
      <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />
    )
    const fake = platform.latest()
    expect(screen.queryByText('Connecting to Test host…')).toBeNull()

    await act(() => { vi.advanceTimersByTime(999) })
    expect(screen.queryByText('Connecting to Test host…')).toBeNull()

    await act(() => { vi.advanceTimersByTime(1) })
    expect(screen.getByText('Connecting to Test host…')).toBeOnTheScreen()

    await act(() => fake.open())
    expect(screen.queryByText('Connecting to Test host…')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('counts a waiting retry down every second', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    vi.setSystemTime(new Date(2026, 11, 12, 12, 0, 0))
    const { platform } = await mount(
      <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />
    )
    const fake = platform.latest()
    await act(() => fake.setState({
      kind: 'waiting', retryInMs: 8_000, last: { kind: 'networkLost', cause: 'test' }
    }))
    expect(screen.getByText('Can’t reach Test host. Retrying in 8\u00A0s.', { includeHiddenElements: true })).toBeOnTheScreen()

    await act(() => { vi.advanceTimersByTime(1_000) })
    expect(screen.getByText('Can’t reach Test host. Retrying in 7\u00A0s.', { includeHiddenElements: true })).toBeOnTheScreen()
  } finally {
    vi.useRealTimers()
  }
})

it('starts a retry countdown from the real clock, not the last time it ticked', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    vi.setSystemTime(new Date(2026, 11, 12, 12, 0, 0))
    const { platform } = await mount(
      <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />
    )
    const fake = platform.latest()
    fake.answer('session.resume', () => ({ session_id: 'run-1', stored_session_id: 'stored-1', running: false, messages: [] }))
    await act(() => fake.open())
    expect(await screen.findByText('No messages yet.')).toBeOnTheScreen()

    // The clock stopped when the session opened; time moves on while nothing needs it.
    await act(() => { vi.advanceTimersByTime(5 * 60_000) })
    await act(() => fake.setState({
      kind: 'waiting', retryInMs: 1_000, last: { kind: 'networkLost', cause: 'test' }
    }))
    expect(screen.getByText('Can’t reach Test host. Retrying in 1\u00A0s.', { includeHiddenElements: true }))
      .toBeOnTheScreen()
    expect(screen.queryByText('Can’t reach Test host. Retrying in 301\u00A0s.', { includeHiddenElements: true })).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('says offline when the platform has no network, with the bar as the send reason', async () => {
  const { platform } = await mount(
    <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />
  )
  await act(() => platform.lifecycle().network(false))
  expect(screen.getByRole('status', { name: 'Offline.' })).toBeOnTheScreen()

  await fireEvent.changeText(screen.getByLabelText('Message'), 'Offline.')
  expect(button('Send')).toBeDisabled()
  expect(button('Send')).toHaveProp('accessibilityHint', 'Offline.')

  await act(() => platform.lifecycle().network(true))
  expect(screen.queryByRole('status', { name: 'Offline.' })).toBeNull()
})

it('shows sign-in needed as an alert and opens the sign-in screen', async () => {
  const onSignIn = vi.fn()
  const { platform } = await mount(
    <SessionScreen host={testHost} sessionId="stored-1" onSignIn={onSignIn} onBack={vi.fn()} />
  )
  const fake = platform.latest()
  await act(() => fake.setState({ kind: 'signInRequired' }))

  expect(screen.getByRole('alert', { name: 'Test host needs you to sign in again.' })).toBeOnTheScreen()
  await fireEvent.press(button('Sign in'))
  expect(onSignIn).toHaveBeenCalledOnce()
})

async function mountSessions(width: number) {
  await act(() => setWidth(width))
  const { platform, view } = await mount(<HostSessionsLayout />)
  const fake = platform.latest()
  fake.answer('session.list', () => ({ sessions: [
    { id: 'first', title: 'First session' }, { id: 'second', title: 'Second session' }
  ] }))
  fake.answer('session.resume', ({ session_id }) => ({
    session_id: `run-${session_id}`, stored_session_id: session_id, running: false,
    messages: [{ role: 'assistant', text: `Transcript for ${session_id}` }]
  }))
  await act(() => fake.open())
  return {
    platform,
    fake,
    async showSession(sessionId: string | undefined) {
      navigation.sessionId = sessionId
      await view.rerender(<HostSessionsLayout />)
    }
  }
}

const sessionPath = (sessionId: string) => ({
  pathname: '/sessions/[hostId]/[sessionId]', params: { hostId: testHost.id, sessionId }
})

it('keeps the sessions list mounted while opening, switching and creating sessions at 768 dp', async () => {
  const { fake, platform, showSession } = await mountSessions(768)
  expect(screen.getByText('Pick a session')).toBeOnTheScreen()
  expect(screen.queryByRole('button', { selected: true })).toBeNull()

  const created = Promise.withResolvers<unknown>()
  fake.answer('session.create', () => created.promise)
  await fireEvent.press(button('New session'))

  await fireEvent.press(button('First session'))
  expect(navigation.router.push).toHaveBeenLastCalledWith(sessionPath('first'))
  await showSession('first')
  expect(await screen.findByText('Transcript for first')).toBeOnTheScreen()
  expect(screen.queryByText('Pick a session')).toBeNull()
  // The sidebar marks the open session, and is the only way between sessions: no back control.
  expect(screen.getByRole('button', { name: 'First session', selected: true })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Second session', selected: false })).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: 'Back to sessions' })).toBeNull()

  await fireEvent.press(button('Second session'))
  expect(navigation.router.replace).toHaveBeenLastCalledWith(sessionPath('second'))
  await showSession('second')
  expect(await screen.findByText('Transcript for second')).toBeOnTheScreen()
  expect(screen.queryByText('Transcript for first')).toBeNull()
  expect(screen.getByRole('button', { name: 'Second session', selected: true })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'First session', selected: false })).toBeOnTheScreen()

  const methods = fake.request.mock.calls.map(([method]) => method)
  expect(methods.filter(method => method === 'session.list')).toHaveLength(1)
  expect(platform.built).toHaveLength(1)

  await act(() => created.resolve({ session_id: 'run-new', stored_session_id: 'new', messages: [] }))
  expect(navigation.router.replace).toHaveBeenLastCalledWith(sessionPath('new'))
  expect(navigation.router.push).toHaveBeenCalledOnce()
  await showSession('new')
  expect(await screen.findByText('Transcript for new')).toBeOnTheScreen()
  expect(button('First session')).toBeOnTheScreen()
})

it('opens a separate session screen at 767 dp and returns to the sessions list', async () => {
  const { showSession } = await mountSessions(767)
  expect(screen.queryByText('Pick a session')).toBeNull()
  expect(screen.queryByLabelText('Message')).toBeNull()

  await fireEvent.press(button('First session'))
  expect(navigation.router.push).toHaveBeenLastCalledWith(sessionPath('first'))
  await showSession('first')
  expect(await screen.findByText('Transcript for first')).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: 'Second session' })).toBeNull()

  await fireEvent.press(button('Back to sessions'))
  expect(navigation.router.dismissTo).toHaveBeenLastCalledWith({
    pathname: '/sessions/[hostId]', params: { hostId: testHost.id }
  })
  await showSession(undefined)
  expect(button('Second session')).toBeOnTheScreen()
  expect(screen.queryByLabelText('Message')).toBeNull()
})

it('keeps the gateway open through resizing the list with a session creation in progress', async () => {
  const { fake, platform, showSession } = await mountSessions(767)
  const created = Promise.withResolvers<unknown>()
  fake.answer('session.create', () => created.promise)
  await fireEvent.press(button('New session'))
  expect(fake.request).toHaveBeenCalledWith('session.create', expect.anything())

  await act(() => setWidth(768))
  expect(screen.getByText('Pick a session')).toBeOnTheScreen()
  expect(platform.built).toHaveLength(1)
  expect(fake.gateway.stop).not.toHaveBeenCalled()

  await act(() => created.resolve({ session_id: 'run-new', stored_session_id: 'new', messages: [] }))
  expect(navigation.router.push).toHaveBeenLastCalledWith(sessionPath('new'))
  await showSession('new')
  expect(await screen.findByText('Transcript for new')).toBeOnTheScreen()

  await showSession(undefined)
  await act(() => setWidth(767))
  expect(screen.queryByText('Pick a session')).toBeNull()
  expect(button('First session')).toBeOnTheScreen()
  expect(platform.built).toHaveLength(1)
})

it('says when the list is loading, empty, stale or could not grow', async () => {
  const { platform } = await mount(
    <SessionsScreen focused host={testHost} onOpen={vi.fn()} onSignIn={vi.fn()} onEditHost={vi.fn()} onBack={vi.fn()} />
  )
  const fake = platform.latest()
  expect(screen.getByLabelText('Loading sessions…')).toBeOnTheScreen()

  fake.answer('session.list', () => ({ sessions: [] }))
  fake.answer('session.create', () => Promise.reject(new Error('refused')))
  await act(() => fake.open())
  expect(await screen.findByText('No sessions yet.')).toBeOnTheScreen()
  expect(screen.queryByLabelText('Loading sessions…')).toBeNull()

  await fireEvent.press(button('New session'))
  expect(await screen.findByText('The session could not be created. Try again.')).toBeOnTheScreen()
})

it('groups the sidebar by day and keeps the connection and its actions there', async () => {
  await act(() => setWidth(1280))
  const { platform } = await mount(<HostSessionsLayout />)
  const fake = platform.latest()
  const seconds = (ms: number) => Math.floor(ms / 1000)
  const lastWeek = Date.now() - 7 * 24 * 60 * 60 * 1000
  fake.answer('session.list', () => ({ sessions: [
    { id: 'new', title: 'Just now', last_active_at: seconds(Date.now()) },
    { id: 'old', title: 'Last week', last_active_at: seconds(lastWeek) }
  ] }))
  expect(button('New session')).toBeDisabled()
  expect(screen.getByLabelText('Loading sessions…')).toBeOnTheScreen()
  await act(() => fake.open())

  expect(await screen.findByRole('header', { name: 'Today' })).toBeOnTheScreen()
  expect(screen.queryByLabelText('Loading sessions…')).toBeNull()
  expect(screen.getByRole('header', { name: 'Earlier' })).toBeOnTheScreen()
  expect(button('Just now, now')).toBeOnTheScreen()
  expect(button('Last week, 7 d')).toBeOnTheScreen()
  expect(button('Switch host, Test host, Connected')).toBeOnTheScreen()
  await fireEvent.press(button('Switch host, Test host, Connected'))
  expect(navigation.router.dismissTo).toHaveBeenLastCalledWith('/')

  await act(() => fake.drop())
  expect(button('Switch host, Test host, Offline')).toBeOnTheScreen()
  expect(button('New session')).toBeDisabled()
  await fireEvent.press(button('Retry now'))
  expect(fake.gateway.wake).toHaveBeenCalledOnce()
  await act(() => fake.setState({ kind: 'signInRequired' }))
  await fireEvent.press(button('Sign in'))
  expect(navigation.router.push).toHaveBeenLastCalledWith({ pathname: '/sign-in/[hostId]', params: { hostId: testHost.id } })
})

/** The archived route's answer, or its refusal. */
const archivedRows = [
  { id: 'a1', title: 'Photo backup', preview: 'Every night', last_active: Date.now() / 1000, archived: true },
  { id: 'a2', title: 'Old laptop', last_active: 1, archived: true }
]

it.each([
  ['the phone list', SessionsScreen, 1],
  ['the sidebar', SessionsSidebar, 1280]
] as const)('switches %s between the sessions and the archived ones', async (_name, Sessions, width) => {
  await act(() => setWidth(width))
  const onOpen = vi.fn()
  const { platform, host } = await mount(
    <Sessions focused host={testHost} onOpen={onOpen} onSignIn={vi.fn()} onEditHost={vi.fn()} onBack={vi.fn()} />
  )
  host.request.mockResolvedValue({ sessions: archivedRows })
  const fake = platform.latest()
  fake.answer('session.list', () => ({ sessions: [{ id: 's1', title: 'Counting', last_active_at: 1 }] }))
  await act(() => fake.open())
  expect(await screen.findByText('Counting')).toBeOnTheScreen()
  expect(screen.queryByText('Photo backup')).toBeNull()
  expect(screen.getByRole('tab', { name: 'Sessions', selected: true })).toBeOnTheScreen()

  await fireEvent.press(screen.getByRole('tab', { name: 'Archived' }))
  expect(screen.getByRole('tab', { name: 'Archived', selected: true })).toBeOnTheScreen()
  expect(screen.queryByText('Counting')).toBeNull()
  // The archived list is not grouped by day.
  expect(screen.queryByRole('header', { name: 'Today' })).toBeNull()
  expect(screen.queryByRole('header', { name: 'Earlier' })).toBeNull()
  await fireEvent.press(screen.getByRole('button', { name: /^Old laptop/ }))
  expect(onOpen).toHaveBeenLastCalledWith('a2')

  await fireEvent.press(screen.getByRole('tab', { name: 'Sessions' }))
  expect(screen.getByText('Counting')).toBeOnTheScreen()
  expect(screen.queryByText('Old laptop')).toBeNull()
})

it.each([
  ['an empty archive', () => Promise.resolve({ sessions: [] }), 'No archived sessions.'],
  ['a host without the route', () => Promise.reject(new HermesError({ kind: 'unexpected', status: 404 })),
    'Test host doesn’t list archived sessions.']
] as const)('says so for %s, on the phone list and the sidebar', async (_name, answer, message) => {
  for (const [Sessions, width] of [[SessionsScreen, 390], [SessionsSidebar, 1280]] as const) {
    await act(() => setWidth(width))
    const { platform, host, view } = await mount(
      <Sessions focused host={testHost} onOpen={vi.fn()} onSignIn={vi.fn()} onEditHost={vi.fn()} onBack={vi.fn()} />
    )
    host.request.mockImplementation(answer)
    const fake = platform.latest()
    fake.answer('session.list', () => ({ sessions: [{ id: 's1', title: 'Counting' }] }))
    await act(() => fake.open())
    await fireEvent.press(screen.getByRole('tab', { name: 'Archived' }))
    expect(await screen.findByText(message)).toBeOnTheScreen()
    expect(screen.queryByLabelText('Loading sessions…')).toBeNull()
    expect(screen.queryByText('Xolo could not refresh the sessions.')).toBeNull()
    await view.unmount()
  }
})

it('keeps a failed refresh of one list off the other', async () => {
  const { platform, host } = await mount(
    <SessionsScreen focused host={testHost} onOpen={vi.fn()} onSignIn={vi.fn()} onEditHost={vi.fn()} onBack={vi.fn()} />
  )
  host.request.mockRejectedValue(new HermesError({ kind: 'server', status: 500 }))
  const fake = platform.latest()
  fake.answer('session.list', () => ({ sessions: [] }))
  await act(() => fake.open())
  expect(await screen.findByText('No sessions yet.')).toBeOnTheScreen()
  expect(screen.queryByText('Xolo could not refresh the sessions.')).toBeNull()
  await fireEvent.press(screen.getByRole('tab', { name: 'Archived' }))
  expect(screen.getByText('Xolo could not refresh the sessions.')).toBeOnTheScreen()
})

it('keeps the composer shut until the session loads, and a draft through a lost connection', async () => {
  const onBack = vi.fn()
  const { platform } = await mount(
    <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={onBack} />
  )
  const fake = platform.latest()
  const message = () => screen.getByLabelText('Message')
  expect(message().props.editable).toBe(false)

  let loads = 0
  fake.answer('session.resume', () => (++loads === 1
    ? Promise.reject(new Error('refused'))
    : { session_id: 'run-1', stored_session_id: 'stored-1', running: false, messages: [] }))
  await act(() => fake.open())
  expect(await screen.findByText('Xolo could not load this session.')).toBeOnTheScreen()
  expect(message().props.editable).toBe(false)

  await fireEvent.press(button('Retry'))
  expect(await screen.findByText('No messages yet.')).toBeOnTheScreen()
  expect(message().props.editable).toBe(true)

  await fireEvent.changeText(message(), 'Keep this.')
  await act(() => fake.drop())
  await fireEvent.press(button('Send'))
  expect(message().props.value).toBe('Keep this.')
  expect(fake.request).not.toHaveBeenCalledWith('prompt.submit', expect.anything())

  await fireEvent.press(button('Back to sessions'))
  expect(onBack).toHaveBeenCalledOnce()
})

it('keeps the composer draft across switching sessions and a restart', async () => {
  const fake = fakeAppApi()
  const saved = storeDrafts(fake.api)
  const platform = fakePlatform()
  const page = (sessionId: string) => (
    <SessionScreen host={testHost} sessionId={sessionId} onSignIn={vi.fn()} onBack={vi.fn()} />
  )
  const view = await renderPage(page('stored-1'), fake, platform)
  const answer = (gateway: ReturnType<typeof platform.latest>) => {
    answerSession(gateway)
    return act(() => gateway.open())
  }
  await answer(platform.latest())
  expect(await screen.findByText('No messages yet.')).toBeOnTheScreen()
  const message = () => screen.getByLabelText('Message')

  await fireEvent.changeText(message(), 'Half a thought.')
  expect(saved.size).toBe(0)
  await act(() => view.rerender(page('stored-2')))
  expect(saved.get(`${testHost.id}/stored-1`)).toBe('Half a thought.')
  answerSession(platform.latest())
  await act(() => platform.latest().open())
  await vi.waitFor(() => expect(message().props.editable).toBe(true))
  await vi.waitFor(() => expect(message().props.value).toBe(''))
  await fireEvent.changeText(message(), 'Other session')
  await act(() => view.rerender(page('stored-1')))
  expect(saved.get(`${testHost.id}/stored-2`)).toBe('Other session')

  await vi.waitFor(() => expect(message().props.value).toBe('Half a thought.'))
  await view.unmount()

  const restarted = fakePlatform()
  const restartedView = await renderPage(page('stored-1'), fake, restarted)
  await answer(restarted.latest())
  expect(await screen.findByText('No messages yet.')).toBeOnTheScreen()
  await vi.waitFor(() => expect(screen.getByLabelText('Message').props.value).toBe('Half a thought.'))
  await restartedView.unmount()
})

it('saves the draft once per pause, and at once on blur, background and switching', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    const fake = fakeAppApi()
    const saved = storeDrafts(fake.api)
    const platform = fakePlatform()
    const view = await renderPage(
      <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />, fake, platform
    )
    answerSession(platform.latest())
    await act(() => platform.latest().open())
    expect(await screen.findByText('No messages yet.')).toBeOnTheScreen()
    await act(async () => { await Promise.resolve() })
    const message = () => screen.getByLabelText('Message')

    await fireEvent.changeText(message(), 'H')
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    await fireEvent.changeText(message(), 'Hi')
    await act(async () => { await vi.advanceTimersByTimeAsync(399) })
    expect(fake.api.drafts.set).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(fake.api.drafts.set).toHaveBeenCalledExactlyOnceWith(testHost.id, 'stored-1', 'Hi')
    expect(saved.get(`${testHost.id}/stored-1`)).toBe('Hi')

    // Losing focus saves at once and cancels the pause.
    await fireEvent.changeText(message(), 'Blurred')
    await fireEvent(message(), 'blur')
    expect(fake.api.drafts.set).toHaveBeenLastCalledWith(testHost.id, 'stored-1', 'Blurred')
    const afterBlur = fake.api.drafts.set.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(fake.api.drafts.set).toHaveBeenCalledTimes(afterBlur)

    // Going to the background saves at once, before a phone stops its timers.
    await fireEvent.changeText(message(), 'Away')
    await act(() => platform.lifecycle().activity('background'))
    expect(fake.api.drafts.set).toHaveBeenLastCalledWith(testHost.id, 'stored-1', 'Away')
    const afterBackground = fake.api.drafts.set.mock.calls.length
    await act(() => platform.lifecycle().activity('active'))
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(fake.api.drafts.set).toHaveBeenCalledTimes(afterBackground)

    // Switching session writes the old one’s draft at once.
    await fireEvent.changeText(message(), 'Switched')
    await act(() => view.rerender(
      <SessionScreen host={testHost} sessionId="stored-2" onSignIn={vi.fn()} onBack={vi.fn()} />
    ))
    expect(fake.api.drafts.set).toHaveBeenLastCalledWith(testHost.id, 'stored-1', 'Switched')
    answerSession(platform.latest())
    await act(() => platform.latest().open())
    await flushPromises()
    await fireEvent.changeText(screen.getByLabelText('Message'), 'Second session')
    const beforeSecondPause = fake.api.drafts.set.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(fake.api.drafts.set).toHaveBeenLastCalledWith(testHost.id, 'stored-2', 'Second session')
    expect(fake.api.drafts.set).toHaveBeenCalledTimes(beforeSecondPause + 1)
  } finally {
    vi.useRealTimers()
  }
})

it('deletes a sent draft once the host accepts it, and keeps it when the host refuses', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    const fake = fakeAppApi()
    const saved = storeDrafts(fake.api)
    const platform = fakePlatform()
    const view = await renderPage(
      <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />, fake, platform
    )
    const gateway = platform.latest()
    answerSession(gateway)
    await act(() => gateway.open())
    expect(await screen.findByText('No messages yet.')).toBeOnTheScreen()
    await act(async () => { await Promise.resolve() })
    const message = () => screen.getByLabelText('Message')
    const key = `${testHost.id}/stored-1`

    await fireEvent.changeText(message(), 'Saved')
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saved.get(key)).toBe('Saved')

    // A pause is pending when Send is pressed: the acceptance must win over any late write.
    await fireEvent.changeText(message(), 'Sent')
    const admitted = Promise.withResolvers<unknown>()
    gateway.answer('prompt.submit', () => admitted.promise)
    await fireEvent.press(button('Send'))
    expect(message().props.value).toBe('')
    const writesBeforeAnswer = fake.api.drafts.set.mock.calls.length
    await act(async () => {
      admitted.resolve({ admission_id: 'a1' })
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(saved.has(key)).toBe(false)
    expect(fake.api.drafts.delete).toHaveBeenCalledWith(testHost.id, 'stored-1')
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(saved.has(key)).toBe(false)
    expect(fake.api.drafts.set).toHaveBeenCalledTimes(writesBeforeAnswer)

    // A refusal keeps the text, even when no pause had saved it yet.
    gateway.answer('prompt.submit', () => { throw new Error('refused') })
    await fireEvent.changeText(message(), 'Refused')
    await fireEvent.press(button('Send'))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(message().props.value).toBe('Refused')
    expect(saved.get(key)).toBe('Refused')
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(saved.get(key)).toBe('Refused')
    await view.unmount()
  } finally {
    vi.useRealTimers()
  }
})

it('does not restore a sent draft when the session is reopened before the host accepts', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    const fake = fakeAppApi()
    const saved = storeDrafts(fake.api)
    const platform = fakePlatform()
    const page = (sessionId: string) => (
      <SessionScreen host={testHost} sessionId={sessionId} onSignIn={vi.fn()} onBack={vi.fn()} />
    )
    const view = await renderPage(page('stored-1'), fake, platform)
    answerSession(platform.latest())
    await act(() => platform.latest().open())
    await flushPromises()
    const message = () => screen.getByLabelText('Message')
    const key = `${testHost.id}/stored-1`

    await fireEvent.changeText(message(), 'Sending')
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saved.get(key)).toBe('Sending')
    const admitted = Promise.withResolvers<unknown>()
    platform.latest().answer('prompt.submit', () => admitted.promise)
    await fireEvent.press(button('Send'))
    expect(message().props.value).toBe('')

    // Leave and come back before prompt.submit answers: the sent text must not load back in.
    await act(() => view.rerender(page('stored-2')))
    answerSession(platform.latest())
    await act(() => platform.latest().open())
    await flushPromises()
    await act(() => view.rerender(page('stored-1')))
    answerSession(platform.latest())
    await act(() => platform.latest().open())
    await flushPromises()
    expect(message().props.value).toBe('')

    await act(async () => {
      admitted.resolve({ admission_id: 'a1' })
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    await flushPromises()
    expect(saved.has(key)).toBe(false)
    expect(message().props.value).toBe('')
    await fireEvent.changeText(message(), 'Fresh')
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saved.get(key)).toBe('Fresh')
    await view.unmount()
  } finally {
    vi.useRealTimers()
  }
})

it.each([
  ['too large', new DataError('tooLarge'), 'This draft is too long to keep on the device.'],
  ['unreadable', new DataError('unreadable'), "This draft isn't saved on the device."]
] as const)('shows the %s draft message once and still sends', async (_name, error, text) => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    const fake = fakeAppApi()
    storeDrafts(fake.api)
    const platform = fakePlatform()
    await renderPage(
      <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />, fake, platform
    )
    const gateway = platform.latest()
    answerSession(gateway)
    await act(() => gateway.open())
    expect(await screen.findByText('No messages yet.')).toBeOnTheScreen()
    await act(async () => { await Promise.resolve() })
    const message = () => screen.getByLabelText('Message')

    fake.api.drafts.set.mockRejectedValue(error)
    fake.api.drafts.delete.mockRejectedValue(error)
    await fireEvent.changeText(message(), 'Long')
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(screen.getAllByText(text)).toHaveLength(1)
    expect(message().props.value).toBe('Long')

    await fireEvent.changeText(message(), 'Longer')
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(screen.getAllByText(text)).toHaveLength(1)
    expect(fake.api.drafts.set.mock.calls.length).toBeGreaterThanOrEqual(2)

    gateway.answer('prompt.submit', () => ({ admission_id: 'a1' }))
    await fireEvent.press(button('Send'))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(gateway.request).toHaveBeenCalledWith('prompt.submit', expect.objectContaining({ text: 'Longer' }))
    expect(message().props.value).toBe('')
  } finally {
    vi.useRealTimers()
  }
})

it.each([
  ['the phone list', 767],
  ['the sidebar', 1280]
])('shows the host’s live states in %s, and asks only while it is on screen', async (_name, width) => {
  await act(() => setWidth(width))
  const { platform, view } = await mount(<HostSessionsLayout />)
  const fake = platform.latest()
  fake.answer('session.list', () => ({ sessions: [
    { id: 'busy', title: 'Busy session' }, { id: 'asks', title: 'Asking session' }
  ] }))
  fake.answer('session.active_list', () => ({ sessions: [
    { id: 'busy', session_key: 'busy', status: 'working' }, { id: 'asks', session_key: 'asks', status: 'waiting' }
  ] }))
  await act(() => fake.open())

  expect(await screen.findByRole('button', { name: 'Busy session, running' })).toBeOnTheScreen()
  expect(button('Asking session, needs your answer')).toBeOnTheScreen()

  const polls = () => fake.request.mock.calls.filter(([method]) => method === 'session.active_list').length
  const asked = polls()
  navigation.covered = true
  await view.rerender(<HostSessionsLayout />)
  // Losing focus changes no row, and asks nothing.
  expect(button('Busy session, running')).toBeOnTheScreen()
  expect(button('Asking session, needs your answer')).toBeOnTheScreen()
  expect(polls()).toBe(asked)

  // Meanwhile the asking session finishes. On return the old check stays until the first
  // answer arrives, then only the finished row changes.
  const first = Promise.withResolvers<unknown>()
  fake.answer('session.active_list', () => first.promise)
  navigation.covered = false
  await view.rerender(<HostSessionsLayout />)
  expect(polls()).toBe(asked + 1)
  expect(button('Busy session, running')).toBeOnTheScreen()
  expect(button('Asking session, needs your answer')).toBeOnTheScreen()
  await act(async () => { first.resolve({ sessions: [{ id: 'busy', session_key: 'busy', status: 'working' }] }) })
  await flushPromises()
  expect(button('Busy session, running')).toBeOnTheScreen()
  expect(button('Asking session')).toBeOnTheScreen()
  expect(screen.queryByText('Needs you')).toBeNull()
})
