import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import { AccessibilityInfo, Platform } from 'react-native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ActivityBar, LABEL_MIN_MS, type Activity } from './ActivityBar'
import { ThemeProvider } from './theme'

// Stands for the view that moves with the composer by the keyboard's own frames (ADR 0016).
vi.mock('./keyboard', async () => {
  const { View } = await import('react-native')
  return { KeyboardLifted: (props: object) => <View testID="rides-the-keyboard" {...props} /> }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
})
afterEach(() => { vi.useRealTimers() })

const onRoom = vi.fn()
const bar = (activity?: Activity) => (
  <ThemeProvider><ActivityBar activity={activity} onRoom={onRoom} /></ThemeProvider>
)
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
const status = () => screen.getByRole('status')

it('holds each label for its minimum, and never shows a step that was shorter', async () => {
  const view = await render(bar({ label: 'Reading a file' }))
  await wait(100)
  await view.rerender(bar({ label: 'Running the test' }))
  await wait(100)
  await view.rerender(bar({ label: 'Writing' }))
  await wait(LABEL_MIN_MS - 201)
  expect(status()).toHaveAccessibleName('Reading a file')

  await wait(1)
  expect(status()).toHaveAccessibleName('Writing')
  expect(screen.queryByText('Running the test', { includeHiddenElements: true })).toBeNull()

  // A label that has had its time gives way at once.
  await wait(LABEL_MIN_MS)
  await view.rerender(bar({ label: 'Thinking' }))
  await wait(0)
  expect(status()).toHaveAccessibleName('Thinking')
})

it('keeps the label when a short step comes back to it', async () => {
  const view = await render(bar({ label: 'Working' }))
  await view.rerender(bar({ label: 'Reading a file' }))
  await wait(100)
  await view.rerender(bar({ label: 'Working' }))
  await wait(LABEL_MIN_MS * 2)
  expect(status()).toHaveAccessibleName('Working')
  expect(screen.queryByText('Reading a file', { includeHiddenElements: true })).toBeNull()
})

it('is a status that announces what it does and not its seconds, and cuts no text', async () => {
  await render(bar({ label: 'Running the upload test', time: '12 s' }))
  expect(status()).toHaveAccessibleName('Running the upload test')
  expect(status()).toHaveProp('accessibilityLiveRegion', 'polite')
  expect(screen.queryByText('12 s')).toBeNull()
  expect(screen.getByText('12 s', { includeHiddenElements: true })).toBeOnTheScreen()
  expect(screen.getByText('Running the upload test')).not.toHaveProp('numberOfLines')
  expect(status()).not.toHaveStyle({ height: 48 })
})

it('has iOS queue each label it shows for VoiceOver, never the seconds', async () => {
  const announce = vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions)
  announce.mockClear()
  const platform = Platform.OS
  Object.assign(Platform, { OS: 'ios' })
  try {
    const view = await render(bar({ label: 'Working', time: '1 s' }))
    await view.rerender(bar({ label: 'Working', time: '2 s' }))
    await view.rerender(bar({ label: 'Writing', time: '2 s' }))
    await wait(LABEL_MIN_MS)
    expect(announce.mock.calls).toEqual([['Working', { queue: true }], ['Writing', { queue: true }]])
  } finally {
    Object.assign(Platform, { OS: platform })
  }
})

it('asks for the room it covers, and gives it back as it starts to leave', async () => {
  const view = await render(bar({ label: 'Working', time: '1 s' }))
  await fireEvent(screen.getByTestId('activity-bar'), 'layout', { nativeEvent: { layout: { height: 55.6 } } })
  expect(onRoom).toHaveBeenLastCalledWith(56)

  await view.rerender(bar())
  expect(onRoom).toHaveBeenLastCalledWith(0)
  // What it said stays while it sinks.
  expect(status()).toHaveAccessibleName('Working')
  await wait(150)
  expect(screen.queryByRole('status')).toBeNull()
})

it('arrives and leaves inside what rides the keyboard', async () => {
  const view = await render(bar({ label: 'Working' }))
  const riding = () => within(screen.getByTestId('rides-the-keyboard')).getByRole('status')
  expect(riding()).toBeOnTheScreen()
  await view.rerender(bar())
  expect(riding()).toBeOnTheScreen()
  await wait(1_000)
  expect(screen.queryByTestId('rides-the-keyboard')).toBeNull()
})
