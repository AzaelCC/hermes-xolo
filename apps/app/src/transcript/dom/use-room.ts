import type { Virtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { Covered, KeyboardRoom } from '../keyboard-room'

/** A scroll is over once no scroll event has come for this long. */
const SETTLE_MS = 150

/**
 * Says how much room a keyboard over the transcript would find under its last line, whether the
 * reader is at the end, and which padding is drawn. Silent without `covered`: the view is then
 * resized for the keyboard. Nothing is said while the reader is scrolling: the view must not move
 * under a finger.
 */
export function useRoom(
  scroller: RefObject<HTMLDivElement | null>,
  list: Virtualizer<HTMLDivElement, Element>,
  following: () => boolean | undefined,
  covered: Covered | undefined,
  /** What the activity bar covers above the keyboard: not room under the last line. */
  endRoom: number,
  report: (room: KeyboardRoom) => Promise<void>
) {
  const sent = useRef('')
  const scrolling = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef({ covered, endRoom, report })
  latest.current = { covered, endRoom, report }

  const tell = useCallback(() => {
    const view = scroller.current
    const { covered: padding, endRoom: bar, report: send } = latest.current
    const atEnd = following()
    if (padding === undefined || view === null || view.clientHeight === 0) return
    if (scrolling.current !== undefined || atEnd === undefined) return
    // The height the bar's room is opening or closing to, not where its transition has got to.
    const content = list.getTotalSize() - padding.top - padding.bottom + bar
    const room = {
      slack: Math.max(0, Math.floor(view.clientHeight - content)),
      following: atEnd,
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

  useEffect(() => () => clearTimeout(scrolling.current), [])

  /** On each scroll event: says once the scrolling is over. */
  return useCallback(() => {
    if (latest.current.covered === undefined) return
    clearTimeout(scrolling.current)
    scrolling.current = setTimeout(() => {
      scrolling.current = undefined
      tell()
    }, SETTLE_MS)
  }, [tell])
}
