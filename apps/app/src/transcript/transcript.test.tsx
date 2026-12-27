import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native'
import { setStringAsync } from 'expo-clipboard'
import { Platform, View } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import type { ViewRef } from '../design/focus'
import { ThemeProvider } from '../design/theme'
import type { SessionState } from '../state/session'
import type { TranscriptDomProps } from './dom/transcript-dom'
import type { TranscriptItem } from './model'
import { Transcript } from './transcript'

const dom = vi.hoisted(() => ({ props: undefined as TranscriptDomProps | undefined }))

vi.mock('./dom/transcript-dom', () => ({
  default: (props: TranscriptDomProps) => {
    dom.props = props
    return null
  }
}))
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn(async () => {}) }))
vi.mock('react-native-svg', async () => {
  const svg = await import('react-native')
  return { default: svg.View, Circle: () => null, Path: svg.View }
})

const originalPlatform = Platform.OS

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  vi.clearAllMocks()
  vi.useRealTimers()
})

const items: TranscriptItem[] = [
  { kind: 'user', id: 'u:1', ordinal: 0, text: 'Run **it** again.' },
  {
    kind: 'turn', id: 'u:1/turn/0', state: 'complete', rowIds: [],
    parts: [
      { kind: 'reasoning', id: 'r', text: 'Hmm.', streaming: false },
      { kind: 'text', id: 't0', segment: 0, text: 'It **passed**.', streaming: false }
    ]
  }
]

async function mount() {
  Object.assign(Platform, { OS: 'ios' })
  vi.useFakeTimers()
  const state = { transcript: { items } } as unknown as SessionState
  const session = { subscribe: () => () => {}, getState: () => state }
  await render(<ThemeProvider><Transcript session={session} connected /></ThemeProvider>)
  await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  const show = (id: unknown) => act(async () => { await dom.props!.showMessageActions(id as string) })
  /** Lays out the document's view and the sheet's layer, with the sheet's top at `top`. */
  const layOut = async (top: number) => {
    const event = { nativeEvent: { layout: { x: 0, y: top, width: 390, height: 300 } }, persist() {} }
    for (const view of screen.container.queryAll(node => typeof node.props.onLayout === 'function')) {
      await fireEvent(view, 'layout', event)
    }
  }
  return { show, layOut, user: userEvent.setup({ advanceTimers: async ms => { await vi.advanceTimersByTimeAsync(ms) } }) }
}

it.each([
  ['a user’s message', 'u:1', 'Your message', 'Run **it** again.'],
  ['a reply', 'u:1/turn/0', 'Reply', 'It **passed**.']
])('opens the sheet for %s and copies its source', async (_, id, title, source) => {
  const test = await mount()
  await test.show(id)
  expect(screen.getByRole('header', { name: title })).toBeOnTheScreen()
  await test.user.press(screen.getByRole('button', { name: 'Copy' }))
  expect(setStringAsync).toHaveBeenCalledExactlyOnceWith(source)
  expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
})

it('tells the document how much room the sheet leaves, and lights the message where it says it is', async () => {
  vi.spyOn(View.prototype as unknown as ViewRef, 'measureInWindow').mockImplementation(callback => {
    // The layer of the sheet starts at the window's top; the transcript starts under the header.
    callback(0, 0, 390, 844)
  })
  const test = await mount()
  expect(dom.props!.lift).toBeUndefined()
  await test.show('u:1/turn/0')
  // Nothing is drawn again: the sheet holds only its title and actions.
  expect(screen.queryByText(/passed/)).toBeNull()

  await test.layOut(500)
  expect(dom.props!.lift).toEqual({ id: 'u:1/turn/0', above: 500 - 12, below: 800 + 12 })
  await act(async () => {
    await dom.props!.messageLifted('u:1/turn/0', { x: 8, y: 40, width: 300, height: 90 })
  })
  expect(screen.getByTestId('spotlight', { includeHiddenElements: true })).toHaveStyle({
    left: 8, top: 40, width: 300, height: 90
  })

  // What the WebView says is checked, and a report about another message is not this one's.
  for (const [id, rect] of [['u:1', { x: 0, y: 0, width: 1, height: 1 }],
    ['u:1/turn/0', { x: 'a', y: 0, width: 1, height: 1 }], ['u:1/turn/0', null]] as const) {
    await act(async () => { await dom.props!.messageLifted(id, rect as never) })
    expect(screen.queryByTestId('spotlight', { includeHiddenElements: true })).toBeNull()
  }

  await test.user.press(screen.getByRole('button', { name: 'Copy' }))
  expect(dom.props!.lift).toBeUndefined()
})

it('brings the sheet back and says so when the copy fails', async () => {
  vi.mocked(setStringAsync).mockRejectedValueOnce(new Error('no clipboard'))
  const test = await mount()
  await test.show('u:1')
  await test.user.press(screen.getByRole('button', { name: 'Copy' }))
  expect(screen.getByText('Copy failed. Try again.')).toBeOnTheScreen()
})

it.each([['an id the session does not hold', 'u:9'], ['something that is not an id', { id: 'u:1' }]])(
  'opens nothing for %s', async (_, id) => {
    const test = await mount()
    await test.show(id)
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
  }
)
