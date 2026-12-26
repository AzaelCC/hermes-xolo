import { useLayoutEffect, useRef, type ComponentRef, type RefObject } from 'react'
import { AccessibilityInfo, Platform, type View } from 'react-native'

/** What a ref on a `View` or a `Pressable` holds. */
export type ViewRef = ComponentRef<typeof View>

/**
 * Puts focus on a control: the keyboard's focus everywhere, and a screen reader's too on a phone,
 * where focusing a view does not move it.
 */
export function focusView(node: ViewRef | null | undefined): void {
  if (!node) return
  node.focus()
  if (Platform.OS !== 'web') AccessibilityInfo.sendAccessibilityEvent(node, 'focus')
}

/**
 * Gives focus back to `target` when the layer that took it closes. The caller names the opener, so
 * a phone's screen reader lands on it too instead of on the top of the screen.
 *
 * It runs as the layer leaves, in the same commit that mounts whatever the chosen item opens, and
 * before that mounts: a later effect would pull focus out of the dialog a menu item has just opened.
 */
export function useReturnFocus(open: boolean, target: RefObject<ViewRef | null> | undefined): void {
  const latest = useRef(target)
  latest.current = target
  useLayoutEffect(() => {
    if (!open) return
    return () => focusView(latest.current?.current)
  }, [open])
}
