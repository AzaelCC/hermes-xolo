import { requireNativeView } from 'expo'
import type { ComponentType } from 'react'
import type { NativeSyntheticEvent, ViewProps } from 'react-native'

export interface BackGestureEvent {
  /**
   * `start` and `progress` come only from a swipe; a button's back is a `commit` alone. Each swipe
   * ends in one `commit` or `cancel`.
   */
  phase: 'start' | 'progress' | 'cancel' | 'commit'
  /** Where the finger is across the window, in dp; 0 for `cancel` and `commit`. */
  x: number
  edge: 'left' | 'right'
}

export interface BackGestureViewProps extends ViewProps {
  /** While true, and the view is in a window, back comes here and nowhere else. */
  enabled: boolean
  onBack(event: NativeSyntheticEvent<BackGestureEvent>): void
}

/** Android only: import it from `.android` files. */
export const BackGestureView: ComponentType<BackGestureViewProps> =
  requireNativeView<BackGestureViewProps>('XoloBackGesture')
