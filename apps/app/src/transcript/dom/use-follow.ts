import type { Virtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { TranscriptItem } from '../model'
import { createFollower } from './follow'
import type { OpenStore } from './row-state'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const never = () => false

/**
 * THROWAWAY (#193): keeps what the reader looks at still while a row opens or closes. The column
 * sits at the bottom when it is short, and a shorter end would pull the view down: hold its top
 * where it is and the scrollable height at least as far as the view reaches.
 */
function anchor(view: HTMLDivElement, column: HTMLDivElement | null | undefined): void {
  if (!column) return
  const top = column.offsetTop
  column.style.marginTop = `${top}px`
  column.style.minHeight = `${view.scrollTop + view.clientHeight - top}px`
}

function release(column: HTMLDivElement | null | undefined): void {
  if (!column) return
  column.style.marginTop = ''
  column.style.minHeight = ''
}

/** Ties the follower to the scroller, its virtual list and what the user does to them. */
export function useFollow(
  scroller: RefObject<HTMLDivElement | null>,
  list: Virtualizer<HTMLDivElement, Element>,
  items: readonly TranscriptItem[],
  open: OpenStore,
  /** The view moved other than by following new output. */
  onMoved?: () => void,
  /** A sheet is open about one of the messages, which must stay where it is. */
  paused = false,
  /** THROWAWAY (#193). */
  glide = false,
  /** The list's column, whose height can change without a render. */
  column?: RefObject<HTMLDivElement | null>
) {
  const [follower] = useState(createFollower)
  const [away, setAway] = useState(false)
  const sent = useRef(new Set<string>())
  const liveUntil = useRef(0)
  useEffect(() => follower.stop, [follower])

  const apply = useCallback((change: (view: HTMLDivElement) => void) => {
    const view = scroller.current
    if (view === null) return
    change(view)
    // While following, the view is pinned to the end here, so the list must not correct it too.
    // Otherwise the list's own rule holds it still when rows above it re-measure.
    list.shouldAdjustScrollPositionOnItemSizeChange =
      (follower.following && !follower.paused) || follower.still ? never : undefined
    setAway(follower.away(view))
  }, [follower, list, scroller])

  // Before the effect below, which would otherwise pin the view as the sheet opens.
  useLayoutEffect(() => apply(view => follower.pause(paused, view)), [apply, follower, paused])

  // Every change of the list's size renders this component, so this runs before it is painted.
  useLayoutEffect(() => {
    let isNew = false
    for (const item of items) {
      // A prompt sent from this device (design 0005 §3.3). The host can admit it before the first
      // batch reaches here, so its `sending` status alone does not tell.
      if (item.kind !== 'user' || !(item.status === 'sending' || item.id.startsWith('u:local:'))) continue
      if (sent.current.has(item.id)) continue
      sent.current.add(item.id)
      isNew = true
    }
    // Live output glides; it goes on a moment after the turn ends, for what the end folds away.
    const running = items.some(item => item.kind === 'turn' && item.state === 'running')
    if (running || isNew) liveUntil.current = Date.now() + 600
    follower.setGliding(glide && !reducedMotion() && Date.now() < liveUntil.current)
    apply(view => {
      if (isNew) {
        follower.follow()
        release(column?.current)
      }
      follower.update(view)
    })
  })

  // The viewport changes without a render: the composer grows, the keyboard opens.
  const hasItems = items.length > 0
  useLayoutEffect(() => {
    const view = scroller.current
    if (view === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => apply(current => follower.update(current)))
    observer.observe(view)
    if (glide && column?.current) observer.observe(column.current)
    return () => observer.disconnect()
  }, [apply, column, follower, glide, hasItems, scroller])

  const settle = useRef<ReturnType<typeof setTimeout>>(undefined)
  useLayoutEffect(() => open.subscribe(() => apply(view => {
    follower.stop()
    follower.hold(view, glide ? 340 : 0)
    if (!glide) return
    anchor(view, column?.current)
    clearTimeout(settle.current)
    settle.current = setTimeout(() => apply(current => follower.update(current)), 360)
  })), [apply, column, follower, glide, open])
  useEffect(() => () => clearTimeout(settle.current), [])
  // Once new items arrive the column lays itself out as before.
  const count = items.length
  useLayoutEffect(() => release(column?.current), [column, count])

  const jump = useCallback(() => apply(view => follower.jump(view, {
    reduceMotion: reducedMotion(),
    animate: onSettled => list.scrollToEnd({ behavior: 'smooth', onSettled: () => apply(onSettled) })
  })), [apply, follower, list])

  const touched = useCallback((event: { touches: { length: number } }) => {
    apply(view => follower.touch(event.touches.length > 0, view))
  }, [apply, follower])

  return {
    away,
    jump,
    interrupt: follower.interrupt,
    handlers: {
      onScroll: () => apply(view => { if (follower.scrolled(view)) onMoved?.() }),
      onWheel: follower.interrupt,
      onTouchStart: touched,
      onTouchEnd: touched,
      onTouchCancel: touched
    }
  }
}
