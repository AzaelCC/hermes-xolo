import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { AccessibilityInfo, Animated, Dimensions, Platform, Text, useColorScheme, View } from 'react-native'
import type { TestInstance } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import type { ViewRef } from './focus'
import { ActionSheet } from './index'
import { Overlay } from './Overlay'
import { dismissDistance, dismissVelocity, shouldDismiss } from './drag-to-dismiss'
import { asPlatform, panelOf, styleOf } from './overlay-test-support'
import { ThemeProvider } from './theme'

const originalPlatform = Platform.OS
const originalWindow = Dimensions.get('window')
const originalScreen = Dimensions.get('screen')

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  vi.mocked(useColorScheme).mockReturnValue('light')
  vi.restoreAllMocks()
  Dimensions.set({ window: originalWindow, screen: originalScreen })
  vi.useRealTimers()
})

it('lets go of a sheet dragged far enough, or flicked down, and not one that is moved a little or pulled up', () => {
  expect(shouldDismiss(dismissDistance, 0)).toBe(true)
  expect(shouldDismiss(dismissDistance - 1, 0)).toBe(false)
  expect(shouldDismiss(20, dismissVelocity)).toBe(true)
  expect(shouldDismiss(20, dismissVelocity - 0.1)).toBe(false)
  expect(shouldDismiss(-200, 2)).toBe(false)
  expect(shouldDismiss(0, 2)).toBe(false)
})

/** A finger's history, as React Native's responder system hands it over: one touch, from y0 to y. */
function touches(y0: number, y: number, at: number) {
  return {
    indexOfSingleActiveTouch: 0,
    mostRecentTimeStamp: at,
    numberActiveTouches: 1,
    touchBank: [{
      touchActive: true, identifier: 0, startPageX: 100, startPageY: y0, startTimeStamp: 0,
      currentPageX: 100, currentPageY: y, currentTimeStamp: at,
      previousPageX: 100, previousPageY: y0, previousTimeStamp: at - 16
    }]
  }
}

async function dragBy(handle: TestInstance, dy: number, duration: number) {
  const event = (y: number, at: number) => ({ touchHistory: touches(300, y, at), nativeEvent: { touches: [] } })
  await fireEvent(handle, 'responderGrant', event(300, 1))
  await fireEvent(handle, 'responderMove', event(300 + dy, 1 + duration))
  return () => fireEvent(handle, 'responderRelease', event(300 + dy, 2 + duration))
}

function sheet(onClose: () => void) {
  return <ThemeProvider><ActionSheet visible title="Rust lifetimes question" items={[]} onClose={onClose} /></ThemeProvider>
}

const heading = () => screen.getByRole('header', { name: 'Rust lifetimes question' })
const draggable = () => panelOf(heading()).queryAll(node => node.props.onResponderMove !== undefined)

/** The grabber's strip: the only view in the sheet that answers to a finger being dragged. */
function handleOf() {
  const [handle] = draggable()
  if (!handle) throw new Error('The sheet has no grabber to drag.')
  return handle
}

/** The view that moves with the finger: the panel's wrapper. */
const draggedView = () => panelOf(heading()).parent as TestInstance

it('closes when it is dragged down far enough by its grabber, and follows the finger meanwhile', async () => {
  asPlatform('ios')
  Dimensions.set({ window: { ...originalWindow, width: 390, height: 844 }, screen: { ...originalScreen, width: 390, height: 844 } })
  const onClose = vi.fn()
  await render(sheet(onClose))

  const release = await dragBy(handleOf(), 120, 300)
  expect(styleOf(draggedView()).transform).toEqual([{ translateY: 120 }])
  expect(onClose).not.toHaveBeenCalled()
  await release()

  expect(onClose).toHaveBeenCalledOnce()
})

it('settles back when it is let go too soon, and when the owner keeps it open', async () => {
  vi.useFakeTimers()
  asPlatform('ios')
  Dimensions.set({ window: { ...originalWindow, width: 390, height: 844 }, screen: { ...originalScreen, width: 390, height: 844 } })
  const onClose = vi.fn()
  await render(sheet(onClose))

  const release = await dragBy(handleOf(), 30, 600)
  expect(styleOf(draggedView()).transform).toEqual([{ translateY: 30 }])
  await release()
  expect(onClose).not.toHaveBeenCalled()
  await act(() => vi.advanceTimersByTimeAsync(200))

  expect(styleOf(draggedView()).transform).toEqual([{ translateY: 0 }])
})

it('does not follow a finger that moves up', async () => {
  asPlatform('android')
  Dimensions.set({ window: { ...originalWindow, width: 390, height: 844 }, screen: { ...originalScreen, width: 390, height: 844 } })
  await render(sheet(() => {}))

  await dragBy(handleOf(), -80, 300)

  expect(styleOf(draggedView()).transform).toEqual([{ translateY: 0 }])
})

it('has no grabber to drag when it shows as a dialog', async () => {
  asPlatform('web')
  Dimensions.set({ window: { ...originalWindow, width: 1000, height: 844 }, screen: { ...originalScreen, width: 1000, height: 844 } })
  await render(sheet(() => {}))

  expect(draggable()).toHaveLength(0)
})

/** The animations that were started, with the way each was going and how long it was to take. */
function recordTiming() {
  const runs: { to: unknown; duration: unknown; stopped: boolean }[] = []
  vi.spyOn(Animated, 'timing').mockImplementation((_value, config) => {
    const run = { to: config.toValue, duration: config.duration, stopped: false }
    return {
      start: () => { runs.push(run) },
      stop: () => { run.stopped = true },
      reset: () => {}
    } as Animated.CompositeAnimation
  })
  return runs
}

/** A sheet that something moves with, laid out 120 tall on the window's bottom edge, and so on its way in. */
async function movingSheet(os: 'ios' | 'android' = 'ios') {
  asPlatform(os)
  Dimensions.set({ window: { ...originalWindow, width: 390, height: 844 }, screen: { ...originalScreen, width: 390, height: 844 } })
  vi.spyOn(View.prototype as unknown as ViewRef, 'measureInWindow').mockImplementation(callback => {
    callback(0, 0, 390, 844)
  })
  const runs = recordTiming()
  const progress = new Animated.Value(0)
  const onClose = vi.fn()
  const onReopen = vi.fn()
  const element = (visible: boolean) => (
    <ThemeProvider>
      <ActionSheet visible={visible} title="Rust lifetimes question" items={[]} progress={progress} onClose={onClose} onReopen={onReopen} />
    </ThemeProvider>
  )
  const view = await render(element(true))
  const event = { nativeEvent: { layout: { x: 0, y: 724, width: 390, height: 120 } }, persist() {} }
  for (const laid of screen.container.queryAll(node => typeof node.props.onLayout === 'function')) {
    await fireEvent(laid, 'layout', event)
  }
  return { runs, progress, onClose, onReopen, close: () => view.rerender(element(false)) }
}

it('takes a sheet’s time to cross the screen, and a shorter one to return from a short drag', async () => {
  const test = await movingSheet()
  expect(test.runs).toMatchObject([{ to: 1, duration: 250 }])
  const release = await dragBy(handleOf(), 30, 600)
  await release()
  expect(test.runs).toContainEqual(expect.objectContaining({ to: 0, duration: 150 }))
})

it('stops a sheet a finger takes on its way in, lets it be brought up to its place, and then goes on', async () => {
  const test = await movingSheet()
  // Half way: 60 of its 120 still to come.
  test.progress.setValue(0.5)
  const release = await dragBy(handleOf(), -100, 300)

  expect(test.runs[0]!.stopped).toBe(true)
  expect(styleOf(draggedView()).transform).toEqual([{ translateY: -60 }])
  await release()
  expect(test.runs.filter(run => run.to === 1)).toHaveLength(2)
  expect(test.onClose).not.toHaveBeenCalled()
})

it('turns round a closing sheet that a finger catches and keeps', async () => {
  const test = await movingSheet()
  await test.close()
  const release = await dragBy(handleOf(), 10, 600)
  expect(test.runs.find(run => run.to === 0)!.stopped).toBe(true)
  await release()

  expect(test.onReopen).toHaveBeenCalledOnce()
})

it('lets a closing sheet that is caught and flicked down carry on out', async () => {
  const test = await movingSheet()
  await test.close()
  const release = await dragBy(handleOf(), 120, 300)
  await release()

  expect(test.onReopen).not.toHaveBeenCalled()
  // Off again, from where it was let go.
  expect(test.runs.filter(run => run.to === 0 && run.duration === 250)).toHaveLength(2)
})

it('fades a sheet where it stands under reduce motion', async () => {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true)
  const test = await movingSheet()

  expect(test.runs.at(-1)).toMatchObject({ to: 1, duration: 100 })
  expect(styleOf(panelOf(heading())).transform).toBeUndefined()
  expect(styleOf(panelOf(heading())).opacity).toBe(0)
})

it.each([['ios', expect.any(String) as unknown], ['android', undefined]] as const)(
  'casts a shadow from a %s sheet only where one can move with it', async (os, shadow) => {
    await movingSheet(os)
    expect(styleOf(panelOf(heading())).boxShadow).toEqual(shadow)
  }
)

it('takes no presses on a closing sheet’s footer either', async () => {
  asPlatform('ios')
  Dimensions.set({ window: { ...originalWindow, width: 390, height: 844 }, screen: { ...originalScreen, width: 390, height: 844 } })
  recordTiming()
  const progress = new Animated.Value(0)
  const element = (visible: boolean) => (
    <ThemeProvider>
      <Overlay visible={visible} presentation="sheet" progress={progress} onRequestClose={() => {}} footer={<Text>Below</Text>}>
        <Text>Above</Text>
      </Overlay>
    </ThemeProvider>
  )
  const view = await render(element(true))
  await view.rerender(element(false))

  let node: TestInstance | null = screen.getByText('Below')
  while (node && node.props.pointerEvents === undefined) node = node.parent
  expect(node?.props.pointerEvents).toBe('none')
})
