import { useCallback, useEffect, useState } from 'react'
import { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { useKeyboardCover } from '../design/keyboard'
import { checkedRoom, placeAboveKeyboard, type Covered, type KeyboardRoom } from './keyboard-room'

/** Ties the transcript to the keyboard's cover: see keyboard-room.ts for what moves and why. */
export function useKeyboardRoom() {
  const keyboard = useKeyboardCover()
  // Until the document has said otherwise, it opens at its end.
  const [room, setRoom] = useState<KeyboardRoom>({ slack: 0, following: true, covered: 0 })
  const [covered, setCovered] = useState<Covered>({ top: 0, bottom: 0 })
  const rest = useSharedValue(0)
  const height = keyboard?.height ?? 0
  const moving = keyboard?.moving ?? false

  const placed = placeAboveKeyboard({ height, moving }, room, covered)
  if (placed.covered.top !== covered.top || placed.covered.bottom !== covered.bottom) {
    setCovered(placed.covered)
  }
  const next = placed.rest
  useEffect(() => {
    if (next !== undefined) rest.value = next
  }, [next, rest])

  const keyboardRoom = useCallback(async (value: unknown) => {
    const told = checkedRoom(value)
    if (told !== undefined) setRoom(told)
  }, [])
  const cover = keyboard?.cover
  const style = useAnimatedStyle(() => ({
    flex: 1, minHeight: 0,
    transform: [{ translateY: cover ? -Math.max(0, cover.value - rest.value) : 0 }]
  }))
  return { style, covered, keyboardRoom }
}
