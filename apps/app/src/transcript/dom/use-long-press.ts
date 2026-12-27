import { useEffect, useMemo, useRef, type PointerEvent } from 'react'
import { createLongPress } from './long-press'

/** The long press on the transcript's messages, as handlers for the scroller. */
export function useLongPress(open: (itemId: string) => Promise<void>) {
  const latest = useRef(open)
  latest.current = open
  const press = useMemo(() => createLongPress({
    // The bridge to the native side can fail; there is nothing to show for it.
    open: id => { void latest.current(id).catch(() => {}) },
    selection: () => window.getSelection()
  }), [])
  useEffect(() => press.release, [press])
  return useMemo(() => ({
    scrolled: press.scrolled,
    touchEnd: press.touchEnd,
    handlers: {
      onPointerDown: (event: PointerEvent) => press.down(event),
      onPointerMove: (event: PointerEvent) => press.move(event),
      onPointerUp: (event: PointerEvent) => press.up(event),
      onPointerCancel: press.release,
      onContextMenu: press.contextMenu
    }
  }), [press])
}
