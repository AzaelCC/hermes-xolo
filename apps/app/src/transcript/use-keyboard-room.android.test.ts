import { act, renderHook } from '@testing-library/react-native'
import { expect, it, vi } from 'vitest'
import { useKeyboardRoom } from './use-keyboard-room.android'

const keyboard = vi.hoisted(() => ({ cover: { value: 0 }, height: 0, moving: false }))
vi.mock('../design/keyboard', () => ({ useKeyboardCover: () => ({ ...keyboard }) }))

it('pads the document only once the keyboard has come to rest', async () => {
  const hook = await renderHook(() => useKeyboardRoom())
  await act(() => hook.result.current.keyboardRoom({ slack: 0, following: true, covered: 0 }))

  Object.assign(keyboard, { height: 300, moving: true })
  await hook.rerender({})
  expect(hook.result.current.covered).toEqual({ top: 0, bottom: 0 })

  keyboard.moving = false
  await hook.rerender({})
  expect(hook.result.current.covered).toEqual({ top: 300, bottom: 0 })

  // What is not a report changes nothing.
  await act(() => hook.result.current.keyboardRoom({ slack: -1 }))
  expect(hook.result.current.covered).toEqual({ top: 300, bottom: 0 })
})

it('places a short conversation that first speaks under a keyboard already up', async () => {
  Object.assign(keyboard, { height: 300, moving: false })
  const hook = await renderHook(() => useKeyboardRoom())
  expect(hook.result.current.covered).toEqual({ top: 0, bottom: 0 })
  await act(() => hook.result.current.keyboardRoom({ slack: 500, following: true, covered: 0 }))
  expect(hook.result.current.covered).toEqual({ top: 0, bottom: 300 })
})
