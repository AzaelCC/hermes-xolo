import type { Virtualizer } from '@tanstack/react-virtual'
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { TranscriptItem } from '../model'
import { createFollower } from './follow'
import type { OpenStore } from './row-state'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const never = () => false

/** Ties the follower to the scroller, its virtual list and what the user does to them. */
export function useFollow(
  scroller: RefObject<HTMLDivElement | null>,
  list: Virtualizer<HTMLDivElement, Element>,
  items: readonly TranscriptItem[],
  open: OpenStore,
  /** The view moved other than by following new output. */
  onMoved?: () => void,
  /** A sheet is open about one of the messages, which must stay where it is. */
  paused = false
) {
  const [follower] = useState(createFollower)
  const [away, setAway] = useState(false)
  const sent = useRef(new Set<string>())

  const apply = useCallback((change: (view: HTMLDivElement) => void) => {
    const view = scroller.current
    if (view === null) return
    change(view)
    // While following, the view is pinned to the end here, so the list must not correct it too.
    // Otherwise the list's own rule holds it still when rows above it re-measure.
    list.shouldAdjustScrollPositionOnItemSizeChange = follower.following && !follower.paused ? never : undefined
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
    apply(view => {
      if (isNew) follower.follow()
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
    return () => observer.disconnect()
  }, [apply, follower, hasItems, scroller])

  useLayoutEffect(() => open.subscribe(() => apply(view => follower.hold(view))), [apply, follower, open])

  const jump = useCallback(() => apply(view => follower.jump(view, {
    reduceMotion: reducedMotion(),
    animate: onSettled => list.scrollToEnd({ behavior: 'smooth', onSettled: () => apply(onSettled) })
  })), [apply, follower, list])

  // Undefined while a finger or an animated jump still moves the view.
  const following = useCallback(() => follower.moving ? undefined : follower.following, [follower])

  const touched = useCallback((event: { touches: { length: number } }) => {
    apply(view => follower.touch(event.touches.length > 0, view))
  }, [apply, follower])

  return {
    away,
    jump,
    following,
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
