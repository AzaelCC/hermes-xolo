import { useEffect, useMemo, useRef } from 'react'
import { Animated, PanResponder } from 'react-native'

/** How far down a sheet is dragged, in dp, or how fast (dp per ms) it is flicked, to let it go. */
export const dismissDistance = 96
export const dismissVelocity = 0.8

/** Whether a drag that ended `dy` dp below where it began, moving at `vy`, dismisses the sheet. */
export function shouldDismiss(dy: number, vy: number): boolean {
  return dy >= dismissDistance || (dy > 0 && vy >= dismissVelocity)
}

/**
 * Dragging a bottom sheet down by its grabber (design 0003 §6.8). `offset` is how far the sheet
 * has been pulled; spread `handlers` on the grabber. Letting go past the threshold asks to close,
 * and the sheet comes back up if whoever owns it keeps it open, as a busy dialog does.
 */
export function useDragToDismiss(onDismiss: () => void, settle: number) {
  const offset = useMemo(() => new Animated.Value(0), [])
  const latest = useRef(onDismiss)
  const settleFor = useRef(settle)
  useEffect(() => {
    latest.current = onDismiss
    settleFor.current = settle
  })

  const handlers = useMemo(() => {
    const back = () => Animated.timing(offset, { toValue: 0, duration: settleFor.current, useNativeDriver: false }).start()
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_event, gesture) => offset.setValue(Math.max(0, gesture.dy)),
      onPanResponderRelease: (_event, gesture) => {
        if (shouldDismiss(gesture.dy, gesture.vy)) latest.current()
        back()
      },
      onPanResponderTerminate: back
    }).panHandlers
  }, [offset])

  return { offset, handlers }
}
