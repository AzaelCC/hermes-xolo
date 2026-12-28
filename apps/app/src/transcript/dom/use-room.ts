import type { Virtualizer } from '@tanstack/react-virtual'
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import type { Covered, KeyboardRoom } from '../keyboard-room'

/**
 * Says how much room a keyboard over the transcript would find under its last line, whether the
 * reader is at the end, and which padding is drawn. Silent without `covered`: the view is then
 * resized for the keyboard.
 */
export function useRoom(
  scroller: RefObject<HTMLDivElement | null>,
  list: Virtualizer<HTMLDivElement, Element>,
  following: () => boolean,
  covered: Covered | undefined,
  report: (room: KeyboardRoom) => Promise<void>
) {
  const sent = useRef('')
  const latest = useRef({ covered, report })
  latest.current = { covered, report }

  const tell = useCallback(() => {
    const view = scroller.current
    const { covered: padding, report: send } = latest.current
    if (padding === undefined || view === null || view.clientHeight === 0) return
    const content = list.getTotalSize() - padding.top - padding.bottom
    const room = {
      slack: Math.max(0, Math.floor(view.clientHeight - content)),
      following: following(),
      covered: padding.top
    }
    const told = JSON.stringify(room)
    if (told === sent.current) return
    sent.current = told
    void send(room).catch(() => {})
  }, [following, list, scroller])

  // After the padding is drawn, so that the view is not moved before its content has.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(tell)
    return () => cancelAnimationFrame(frame)
  })

  return tell
}
