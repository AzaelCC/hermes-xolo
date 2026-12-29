import { useEffect, useMemo, useRef } from 'react'
import { Animated, PanResponder, Platform } from 'react-native'

/** How far down a sheet is dragged, in dp, or how fast (dp per ms) it is flicked, to let it go. */
export const dismissDistance = 96
export const dismissVelocity = 0.8

/** Whether a drag that ended `dy` dp below where it began, moving at `vy`, dismisses the sheet. */
export function shouldDismiss(dy: number, vy: number): boolean {
  return dy >= dismissDistance || (dy > 0 && vy >= dismissVelocity)
}

/** What a sheet that is on its way somewhere does when a finger takes it. */
export interface SheetHold {
  /** The finger is down: whatever was moving the sheet stops where it is. */
  grab(): void
  /** How far below its resting place the sheet was then: as far up as the finger may bring it. */
  below(): number
  /** The finger left. `turnBack` is true unless the drag threw the sheet away, or was taken over. */
  letGo(turnBack: boolean): void
}

/**
 * Dragging a bottom sheet down by its grabber (design 0003 §6.8). `offset` is how far the sheet
 * has been pulled; spread `handlers` on the grabber. Letting go past the threshold asks to close,
 * and the sheet comes back up if whoever owns it keeps it open, as a busy dialog does.
 */
export function useDragToDismiss(onDismiss: () => void, settle: number, hold: SheetHold) {
  const offset = useMemo(() => new Animated.Value(0), [])
  const latest = useRef(onDismiss)
  const settleFor = useRef(settle)
  const held = useRef(hold)
  useEffect(() => {
    latest.current = onDismiss
    settleFor.current = settle
    held.current = hold
  })

  const handlers = useMemo(() => {
    const back = () => Animated.timing(offset, {
      toValue: 0, duration: settleFor.current, useNativeDriver: Platform.OS !== 'web'
    }).start()
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        offset.stopAnimation()
        held.current.grab()
      },
      onPanResponderMove: (_event, gesture) => offset.setValue(Math.max(-held.current.below(), gesture.dy)),
      onPanResponderRelease: (_event, gesture) => {
        const dismissed = shouldDismiss(gesture.dy, gesture.vy)
        if (dismissed) latest.current()
        held.current.letGo(!dismissed)
        back()
      },
      onPanResponderTerminate: () => {
        held.current.letGo(false)
        back()
      }
    }).panHandlers
  }, [offset])

  return { offset, handlers }
}
