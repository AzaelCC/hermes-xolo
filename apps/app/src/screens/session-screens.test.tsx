import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { DataError } from '@xolo/data'
import type { ReactElement } from 'react'
import { Dimensions, View } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import SessionRoute from '../../app/sessions/[hostId]/[sessionId]'
import HostSessionsLayout from '../../app/sessions/[hostId]/_layout'
import SessionsRoute from '../../app/sessions/[hostId]/index'
import { StoresProvider } from '../state/provider'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { SessionScreen } from './session'
import { SessionsScreen } from './sessions'

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), dismissTo: vi.fn() },
  sessionId: undefined as string | undefined
}))

vi.mock('expo-router', () => ({
  Stack: () => (
    <>
      <View style={{ display: navigation.sessionId ? 'none' : 'flex' }}><SessionsRoute /></View>
      {navigation.sessionId && <SessionRoute />}
    </>
  ),
  useRouter: () => navigation.router,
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

afterEach(async () => {
  await act(() => Dimensions.set(originalDimensions))
  navigation.sessionId = undefined
  vi.clearAllMocks()
})

function setWidth(width: number) {
  Dimensions.set({ ...originalDimensions, window: { ...originalDimensions.window, width } })
}

async function mount(ui: ReactElement) {
  const fake = fakeAppApi()
  const platform = fakePlatform()
  const view = await render(ui, {
    wrapper: ({ children }) => <StoresProvider api={fake.api} platform={platform.platform}>{children}</StoresProvider>
  })
  return { ...fake, platform, view }
}

const button = (name: string) => screen.getByRole('button', { name })

it('lists the sessions, creates one and offers sign-in when the connection needs it', async () => {
  const onOpen = vi.fn()
  const onSignIn = vi.fn()
  const { platform } = await mount(
    <SessionsScreen host={testHost} onOpen={onOpen} onSignIn={onSignIn} onEditHost={vi.fn()} onBack={vi.fn()} />
  )
  const fake = platform.latest()
  expect(screen.getByText('Connecting…')).toBeOnTheScreen()
  expect(button('New session')).toBeDisabled()

  fake.answer('session.list', () => ({ sessions: [{ id: 'stored-1', title: 'Counting', preview: 'One, two' }, { id: 'stored-2' }] }))
  fake.answer('session.create', () => ({ session_id: 'run-3', stored_session_id: 'stored-3', messages: [] }))
  await act(() => fake.open())
  expect(await screen.findByText('One, two')).toBeOnTheScreen()
  expect(screen.queryByText('Connecting…')).toBeNull()
  await fireEvent.press(button('Untitled session'))
  expect(onOpen).toHaveBeenLastCalledWith('stored-2')
  await fireEvent.press(button('New session'))
  await vi.waitFor(() => expect(onOpen).toHaveBeenLastCalledWith('stored-3'))

  await act(() => fake.setState({ kind: 'signInRequired' }))
  await fireEvent.press(button('Sign in'))
  expect(onSignIn).toHaveBeenCalledOnce()
})

it('says a header value is missing on the sessions screen and offers Edit host', async () => {
  const fake = fakeAppApi()
  fake.host.authState.mockRejectedValueOnce(new DataError('missingSecret'))
  const onEditHost = vi.fn()
  const platform = fakePlatform()
  const ui = (host: typeof testHost) => (
    <StoresProvider api={fake.api} platform={platform.platform}>
      <SessionsScreen host={host} onOpen={vi.fn()} onSignIn={vi.fn()} onEditHost={onEditHost} onBack={vi.fn()} />
    </StoresProvider>
  )
  const view = await render(ui(testHost))
  const connection = platform.latest()

  expect(await screen.findByText(/A custom header value for this host is missing/)).toBeOnTheScreen()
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
  expect(screen.getByText('Loading session…')).toBeOnTheScreen()
  await act(() => fake.open())
  expect(await screen.findByText('Counting')).toBeOnTheScreen()
  expect(screen.getByText('One.')).toBeOnTheScreen()

  await fireEvent.changeText(screen.getByLabelText('Message'), 'Again.')
  await fireEvent.press(button('Send'))
  expect(fake.request).toHaveBeenCalledWith('prompt.submit', { session_id: 'run-1', text: 'Again.', submission_id: 'id-1' })
  expect(screen.getByLabelText('Message').props.value).toBe('')

  await act(() => {
    fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't' } })
    fake.emit({ type: 'message.delta', session_id: 'run-1', payload: { text: 'Two', turn_id: 't', segment: 0, offset: 0 } })
  })
  expect(screen.getByText('Two')).toBeOnTheScreen()
  expect(screen.getByText('Replying…')).toBeOnTheScreen()
  await act(() => fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'Two.', status: 'complete' } }))
  expect(screen.getByText('Two.')).toBeOnTheScreen()
  expect(screen.queryByText('Replying…')).toBeNull()

  await act(() => fake.emit({ type: 'approval.request', session_id: 'run-1', payload: { prompt_id: 'p', execution_generation: 1 } }))
  expect(screen.getByText(/can’t answer approvals yet/)).toBeOnTheScreen()

  await act(() => fake.drop())
  expect(screen.getByText('Connection lost. Reconnecting…')).toBeOnTheScreen()
  await fireEvent.press(button('Retry now'))
  expect(fake.gateway.wake).toHaveBeenCalledOnce()
  await fireEvent.changeText(screen.getByLabelText('Message'), 'Offline.')
  expect(button('Send')).toBeDisabled()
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

  const created = Promise.withResolvers<unknown>()
  fake.answer('session.create', () => created.promise)
  await fireEvent.press(button('New session'))

  await fireEvent.press(button('First session'))
  expect(navigation.router.push).toHaveBeenLastCalledWith(sessionPath('first'))
  await showSession('first')
  expect(screen.getByText('Transcript for first')).toBeOnTheScreen()
  expect(screen.queryByText('Pick a session')).toBeNull()

  await fireEvent.press(button('Second session'))
  expect(navigation.router.replace).toHaveBeenLastCalledWith(sessionPath('second'))
  await showSession('second')
  expect(screen.getByText('Transcript for second')).toBeOnTheScreen()
  expect(screen.queryByText('Transcript for first')).toBeNull()

  const methods = fake.request.mock.calls.map(([method]) => method)
  expect(methods.filter(method => method === 'session.list')).toHaveLength(1)
  expect(platform.built).toHaveLength(1)

  await act(() => created.resolve({ session_id: 'run-new', stored_session_id: 'new', messages: [] }))
  expect(navigation.router.replace).toHaveBeenLastCalledWith(sessionPath('new'))
  expect(navigation.router.push).toHaveBeenCalledOnce()
  await showSession('new')
  expect(screen.getByText('Transcript for new')).toBeOnTheScreen()
  expect(button('First session')).toBeOnTheScreen()
})

it('opens a separate session screen at 767 dp and returns to the sessions list', async () => {
  const { showSession } = await mountSessions(767)
  expect(screen.queryByText('Pick a session')).toBeNull()
  expect(screen.queryByLabelText('Message')).toBeNull()

  await fireEvent.press(button('First session'))
  expect(navigation.router.push).toHaveBeenLastCalledWith(sessionPath('first'))
  await showSession('first')
  expect(screen.getByText('Transcript for first')).toBeOnTheScreen()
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
  expect(screen.getByText('Transcript for new')).toBeOnTheScreen()

  await showSession(undefined)
  await act(() => setWidth(767))
  expect(screen.queryByText('Pick a session')).toBeNull()
  expect(button('First session')).toBeOnTheScreen()
  expect(platform.built).toHaveLength(1)
})
