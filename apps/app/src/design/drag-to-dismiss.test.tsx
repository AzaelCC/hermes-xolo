import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { Dimensions, Platform, useColorScheme } from 'react-native'
import type { TestInstance } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { ActionSheet } from './index'
import { dismissDistance, dismissVelocity, shouldDismiss } from './drag-to-dismiss'
import { asPlatform, panelOf, styleOf } from './overlay-test-support'
import { ThemeProvider } from './theme'

const originalPlatform = Platform.OS
const originalWindow = Dimensions.get('window')
const originalScreen = Dimensions.get('screen')

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  vi.mocked(useColorScheme).mockReturnValue('light')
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
