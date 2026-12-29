import { render, act } from '@testing-library/react-native'
import { AccessibilityInfo, Dimensions } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { ThemeProvider } from '../design/theme'
import { PageStack } from './page-stack'

const stack = vi.hoisted(() => ({ options: undefined as object | undefined }))
vi.mock('expo-router', () => ({
  Stack: ({ screenOptions }: { screenOptions: object }) => {
    stack.options = screenOptions
    return null
  }
}))

const size = (width: number) => ({ width, height: 800, scale: 1, fontScale: 1 })
const resize = (width: number) => act(async () => {
  Dimensions.set({ window: size(width), screen: size(width) })
})

afterEach(() => { vi.restoreAllMocks() })

async function options(width: number, reduce: boolean) {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(reduce))
  await resize(width)
  await render(<ThemeProvider><PageStack /></ThemeProvider>)
  await act(async () => {})
  return stack.options
}

it('keeps the native transition on a phone', async () => {
  expect(await options(400, false)).toEqual({ headerShown: false, animation: 'default' })
})

it('only fades under reduce motion, the swipe back included', async () => {
  expect(await options(400, true)).toEqual({
    headerShown: false, animation: 'fade', animationDuration: 100, animationMatchesGesture: true
  })
})

it('does not move pages on a wide window', async () => {
  expect(await options(900, false)).toEqual({ headerShown: false, animation: 'none' })
})
