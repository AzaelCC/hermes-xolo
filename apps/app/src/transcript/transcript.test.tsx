import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native'
import { setStringAsync } from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { Animated, Dimensions, Keyboard, Platform, View } from 'react-native'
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
vi.mock('expo-haptics', () => ({
  performAndroidHapticsAsync: vi.fn(async () => {}),
  impactAsync: vi.fn(async () => {}),
  AndroidHaptics: { Long_Press: 'long-press' },
  ImpactFeedbackStyle: { Medium: 'medium' }
}))
vi.mock('react-native-svg', async () => {
  const svg = await import('react-native')
  return { default: svg.View, Circle: () => null, Path: svg.View }
})

const originalPlatform = Platform.OS
const originalWindow = Dimensions.get('window')

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  Dimensions.set({ window: originalWindow, screen: originalWindow })
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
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

async function mount(os: 'ios' | 'android' = 'ios') {
  Object.assign(Platform, { OS: os })
  vi.useFakeTimers()
  const state = { transcript: { items } } as unknown as SessionState
  const session = { subscribe: () => () => {}, getState: () => state }
  await render(<ThemeProvider><Transcript session={session} connected onFirstPaint={() => {}} /></ThemeProvider>)
  await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  const show = (id: unknown, box: unknown = null, held?: boolean) =>
    act(async () => { await dom.props!.showMessageActions(id as string, box as never, held) })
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

/** The layer and the transcript both start at the window's top, and are as tall as this. */
function measureAs(height: number) {
  const window = Dimensions.get('window')
  Dimensions.set({ window: { ...window, height }, screen: { ...window, height } })
  vi.spyOn(View.prototype as unknown as ViewRef, 'measureInWindow').mockImplementation(callback => {
    callback(0, 0, 390, height)
  })
}
const hidden = { includeHiddenElements: true }

it('raises the transcript and the hole together, only as far as clears the sheet', async () => {
  measureAs(600)
  const test = await mount()
  expect(dom.props!.lifted).toBeUndefined()
  // The sheet's top is at 500, so 488 is free: the message ends 52 under that.
  await test.show('u:1/turn/0', { x: 8, y: 450, width: 300, height: 90, view: 600 })
  expect(dom.props!.lifted).toBe('u:1/turn/0')
  // Nothing is drawn again: the sheet holds only its title and actions.
  expect(screen.queryByText(/passed/)).toBeNull()

  await test.layOut(500)
  // The message's 450, less the 52 it rises.
  expect(screen.getByTestId('spotlight', hidden)).toHaveStyle({ left: 8, top: 398, width: 300, height: 90 })

  // A reply that grows is lit as it grows, and stays where it is.
  await act(async () => {
    await dom.props!.messageLifted('u:1/turn/0', { x: 8, y: 450, width: 300, height: 140, view: 600 })
  })
  expect(screen.getByTestId('spotlight', hidden)).toHaveStyle({ height: 90 })

  // What the WebView says is checked, and a report about another message is not this one's.
  for (const [id, box] of [['u:1/turn/0', { x: 'a', y: 0, width: 1, height: 1, view: 600 }], ['u:1/turn/0', null],
    ['u:1', { x: 0, y: 0, width: 1, height: 1, view: 600 }]] as const) {
    await act(async () => { await dom.props!.messageLifted(id, box as never) })
    expect(screen.queryByTestId('spotlight', hidden)).toBeNull()
  }

  await test.user.press(screen.getByRole('button', { name: 'Copy' }))
  // The transcript is the document's again once the sheet has left.
  await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
  expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
  expect(dom.props!.lifted).toBeUndefined()
})

it('puts the keyboard away before it opens, and asks the document again where the message is', async () => {
  measureAs(600)
  const test = await mount()
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 16))
  vi.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
  const dismiss = vi.spyOn(Keyboard, 'dismiss').mockImplementation(() => {})

  let shown: Promise<void> | undefined
  await act(async () => { shown = dom.props!.showMessageActions('u:1', { x: 8, y: 40, width: 300, height: 90, view: 600 }) })
  expect(dismiss).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()

  await act(async () => {
    await vi.advanceTimersByTimeAsync(600)
    await shown
  })
  expect(screen.getByRole('button', { name: 'Copy' })).toBeOnTheScreen()
  await test.layOut(500)
  // The box from before the screen changed is not used, nor one the document measured before it
  // had resized with its view.
  expect(screen.queryByTestId('spotlight', hidden)).toBeNull()
  await act(async () => {
    await dom.props!.messageLifted('u:1', { x: 8, y: 40, width: 300, height: 90, view: 300 })
  })
  expect(screen.queryByTestId('spotlight', hidden)).toBeNull()
  await act(async () => { await dom.props!.messageLifted('u:1', { x: 8, y: 200, width: 300, height: 90, view: 600 }) })
  expect(screen.getByTestId('spotlight', hidden)).toHaveStyle({ top: 200 })
})

it('brings the sheet back and says so when the copy fails', async () => {
  vi.mocked(setStringAsync).mockRejectedValueOnce(new Error('no clipboard'))
  const test = await mount()
  await test.show('u:1')
  await test.user.press(screen.getByRole('button', { name: 'Copy' }))
  expect(screen.getByText('Copy failed. Try again.')).toBeOnTheScreen()
})

it('keeps saying the copy failed when a finger catches the sheet on its way out', async () => {
  vi.mocked(setStringAsync).mockRejectedValueOnce(new Error('no clipboard'))
  measureAs(600)
  // Narrow, so that it is a sheet with a grabber and not a dialog.
  const window = Dimensions.get('window')
  Dimensions.set({ window: { ...window, width: 390 }, screen: { ...window, width: 390 } })
  const test = await mount()
  await test.show('u:1')
  await test.layOut(500)
  await test.user.press(screen.getByRole('button', { name: 'Copy' }))
  await test.layOut(500)
  // A way out that does not end by itself, so that there is something to catch.
  vi.spyOn(Animated, 'timing').mockReturnValue({ start: () => {}, stop: () => {}, reset: () => {} } as Animated.CompositeAnimation)
  await fireEvent(screen.getByRole('header', { name: 'Your message' }), 'accessibilityEscape')
  const [handle] = screen.container.queryAll(node => node.props.onResponderMove !== undefined)
  const touch = {
    touchHistory: {
      indexOfSingleActiveTouch: 0, mostRecentTimeStamp: 1, numberActiveTouches: 1,
      touchBank: [{
        touchActive: true, identifier: 0, startPageX: 100, startPageY: 500, startTimeStamp: 0,
        currentPageX: 100, currentPageY: 500, currentTimeStamp: 1,
        previousPageX: 100, previousPageY: 500, previousTimeStamp: 0
      }]
    },
    nativeEvent: { touches: [] },
    persist() {}
  }
  await fireEvent(handle!, 'responderGrant', touch)
  await fireEvent(handle!, 'responderRelease', touch)

  expect(screen.getByText('Copy failed. Try again.')).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Copy' })).toBeOnTheScreen()
})

it.each([['an id the session does not hold', 'u:9'], ['something that is not an id', { id: 'u:1' }]])(
  'opens nothing for %s', async (_, id) => {
    const test = await mount()
    await test.show(id)
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
  }
)

it.each([
  ['android', () => expect(Haptics.performAndroidHapticsAsync).toHaveBeenCalledExactlyOnceWith('long-press')],
  ['ios', () => expect(Haptics.impactAsync).toHaveBeenCalledExactlyOnceWith('medium')]
] as const)('gives %s’s long-press haptic for a long press, and none for a button', async (os, felt) => {
  const test = await mount(os)
  await test.show('u:1')
  expect(Haptics.performAndroidHapticsAsync).not.toHaveBeenCalled()
  expect(Haptics.impactAsync).not.toHaveBeenCalled()
  await test.show('u:1', null, true)
  felt()
})

it('gives no haptic for a press that opens nothing', async () => {
  const test = await mount()
  await test.show('u:9', null, true)
  expect(Haptics.impactAsync).not.toHaveBeenCalled()
})
