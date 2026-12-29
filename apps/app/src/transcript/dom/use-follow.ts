import type { Key, Virtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { TranscriptItem } from '../model'
import { createFollower } from './follow'
import type { OpenStore } from './row-state'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const never = () => false

function requestFrame(callback: () => void): number {
  return window.requestAnimationFrame(() => callback())
}

function cancelFrame(handle: number): void {
  window.cancelAnimationFrame(handle)
}

interface Anchor {
  index: number
  key: Key
  /** How far into the item the top of the viewport is. */
  offset: number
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
  /** The room under the list, which grows without a render (the activity bar's). */
  room?: RefObject<HTMLDivElement | null>
) {
  const [follower] = useState(createFollower)
  const [away, setAway] = useState(false)
  const sent = useRef(new Set<string>())
  const anchor = useRef<Anchor | null>(null)
  const settleFrame = useRef<number | null>(null)
  const applyRef = useRef<(change: (view: HTMLDivElement) => void) => void>(() => {})

  const remember = useCallback((view: HTMLDivElement) => {
    const item = list.getVirtualItemForOffset(view.scrollTop)
    if (item === undefined) {
      anchor.current = null
      return
    }
    anchor.current = { index: item.index, key: item.key, offset: view.scrollTop - item.start }
  }, [list])

  const restore = useCallback((view: HTMLDivElement) => {
    const held = anchor.current
    if (held === null || held.index >= list.options.count) return
    if (list.options.getItemKey(held.index) !== held.key) return
    const start = list.getOffsetForIndex(held.index, 'start')?.[0]
    if (start === undefined) return
    const top = Math.max(0, start + held.offset)
    if (Math.abs(view.scrollTop - top) > 0.5) view.scrollTop = top
  }, [list])

  const scheduleSettle = useCallback(() => {
    if (settleFrame.current !== null) cancelFrame(settleFrame.current)
    // Two frames after the last resize: the rows measure, then React draws.
    const first = requestFrame(() => {
      const second = requestFrame(() => {
        settleFrame.current = null
        follower.widthSettled()
        applyRef.current(() => {})
      })
      settleFrame.current = second
    })
    settleFrame.current = first
  }, [follower])

  const apply = useCallback((change: (view: HTMLDivElement) => void) => {
    const view = scroller.current
    if (view === null) return
    change(view)
    const pinning = follower.following && !follower.paused
    if (follower.resizing) {
      // A change of width reflows the rows: keep the message the reader is on in view.
      if (!pinning) {
        restore(view)
        follower.placed(view)
      }
    } else if (!pinning) {
      remember(view)
    } else {
      anchor.current = null
    }
    // While following, the view is pinned to the end here, so the list must not correct it too.
    // Otherwise the list's own rule holds it still when rows above it re-measure.
    list.shouldAdjustScrollPositionOnItemSizeChange = pinning ? never : undefined
    setAway(follower.away(view))
    if (follower.resizing) scheduleSettle()
  }, [follower, list, remember, restore, scheduleSettle, scroller])

  useLayoutEffect(() => { applyRef.current = apply }, [apply])
  useEffect(() => () => {
    if (settleFrame.current !== null) cancelFrame(settleFrame.current)
    settleFrame.current = null
  }, [])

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

  // The viewport changes without a render: the composer grows, the keyboard opens, the width changes.
  // So does the room under the list, frame by frame, as it opens for the activity bar.
  const hasItems = items.length > 0
  useLayoutEffect(() => {
    const view = scroller.current
    if (view === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => apply(current => follower.update(current)))
    observer.observe(view)
    if (room?.current) observer.observe(room.current)
    return () => observer.disconnect()
  }, [apply, follower, hasItems, room, scroller])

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
