// Sending the transcript across the DOM boundary as a feed of changes (design 0005 §5.1, §13.3).
// Pure and platform-free, like the rest of the folder: no React, React Native or DOM. The native
// side turns successive item lists into `TranscriptFeed` batches, comparing items by identity, which
// §4.2 and §4.4 preserve; the DOM side applies them in order. Nothing here reads a clock or a frame
// of its own: the scheduler is passed in, so tests drive it, and `emit` is how a batch leaves.

import type { ItemId, TranscriptItem } from './model'

/** One batch of changes for the DOM component (design 0005 §5.1). */
export interface TranscriptFeed {
  /** The previous batch's seq plus 1: the DOM applies batches in this order. */
  seq: number
  /** Replace everything: on open, and after a gap in seq. */
  reset?: readonly TranscriptItem[]
  /** New or changed items, by id. */
  upsert?: readonly TranscriptItem[]
  /** The ids no longer drawn. */
  remove?: readonly ItemId[]
  /** The full order, sent only when the upsert and remove cannot rebuild it. */
  order?: readonly ItemId[]
  /** More history above (design 0004). */
  hasEarlier?: boolean
}

/** The frame batchers are coalesced into: `requestAnimationFrame`, or a fake in tests. */
export type FeedScheduler = (callback: () => void) => void

/** The native side of the feed: successive item lists in, at most one batch per frame out. */
export interface FeedBatcher {
  /**
   * The items as they are now. Several changes within one frame reach `emit` as one batch, and a
   * list that changed nothing sends none. Omit `hasEarlier` to keep the last value.
   */
  update(items: readonly TranscriptItem[], hasEarlier?: boolean): void
  /** Ask for a full replace: the next batch carries `reset` (§5.1). */
  reset(): void
}

export interface FeedBatcherOptions {
  schedule: FeedScheduler
  emit: (batch: TranscriptFeed) => void
  /** More history above; false until history paging sets it (design 0004). */
  hasEarlier?: boolean
}

export function createFeedBatcher({
  schedule,
  emit,
  hasEarlier: initialHasEarlier = false
}: FeedBatcherOptions): FeedBatcher {
  /** What the DOM holds after the last batch; undefined before the first one. */
  let sent: readonly TranscriptItem[] | undefined
  let sentHasEarlier = initialHasEarlier
  /** The latest items and `hasEarlier`, which the next frame's batch carries. */
  let latest: readonly TranscriptItem[] = []
  let latestHasEarlier = initialHasEarlier
  let seq = 0
  let scheduled = false
  let resetPending = false

  function flush(): void {
    scheduled = false
    const previous = sent
    const current = latest
    const earlier = latestHasEarlier
    if (previous === undefined || resetPending) {
      resetPending = false
      seq += 1
      emit({ seq, reset: current, hasEarlier: earlier })
    } else {
      const changes = changesBetween(previous, current)
      const earlierChanged = earlier !== sentHasEarlier
      const changed =
        changes.upsert.length > 0 || changes.remove.length > 0 || changes.order !== undefined
      // Nothing changed since the last batch: no batch, and seq stays where it is.
      if (!changed && !earlierChanged) {
        sent = current
        return
      }
      seq += 1
      const batch: TranscriptFeed = { seq }
      if (changes.upsert.length > 0) batch.upsert = changes.upsert
      if (changes.remove.length > 0) batch.remove = changes.remove
      if (changes.order !== undefined) batch.order = changes.order
      if (earlierChanged) batch.hasEarlier = earlier
      emit(batch)
    }
    sent = current
    sentHasEarlier = earlier
  }

  function request(): void {
    if (scheduled) return
    scheduled = true
    schedule(flush)
  }

  return {
    update(items, hasEarlier) {
      latest = items
      if (hasEarlier !== undefined) latestHasEarlier = hasEarlier
      // A list the DOM already holds schedules no frame, unless a reset was asked for.
      if (!resetPending && sent === latest && latestHasEarlier === sentHasEarlier) return
      request()
    },
    reset() {
      resetPending = true
      request()
    }
  }
}

/** The changes that take `previous` to `next`. */
interface Changes {
  upsert: TranscriptItem[]
  remove: ItemId[]
  order?: ItemId[]
}

/**
 * The batch's changes, by item identity: an item that is the same object is unchanged (§4.2), one
 * whose id is missing from `previous` is new, and one whose id is gone is removed. `order` is sent
 * only when replaying the upserts and removes would not rebuild the list, which is what the DOM
 * does without one: the survivors in their old order, then the new items.
 */
function changesBetween(
  previous: readonly TranscriptItem[],
  next: readonly TranscriptItem[]
): Changes {
  const before = new Map(previous.map(item => [item.id, item]))
  const after = new Set(next.map(item => item.id))

  const upsert = next.filter(item => before.get(item.id) !== item)
  const remove = previous.filter(item => !after.has(item.id)).map(item => item.id)
  const survivors = previous.filter(item => after.has(item.id)).map(item => item.id)
  const added = next.filter(item => !before.has(item.id)).map(item => item.id)
  const rebuilt = [...survivors, ...added]
  const order = sameIds(rebuilt, next.map(item => item.id)) ? undefined : next.map(item => item.id)
  return { upsert, remove, order }
}

function sameIds(left: readonly ItemId[], right: readonly ItemId[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

/** What the DOM side holds between batches. */
export interface FeedState {
  /** The items drawn. */
  items: readonly TranscriptItem[]
  /** The last batch applied; 0 before the first one. */
  seq: number
  /** More history above (design 0004). */
  hasEarlier: boolean
}

/** The DOM starts here; the first batch it receives is a reset. */
export const EMPTY_FEED_STATE: FeedState = { items: [], seq: 0, hasEarlier: false }

/** A batch's outcome: the next state, or that the DOM must ask the host for a reset (§5.1). */
export type FeedResult = { applied: true; state: FeedState } | { applied: false }

/**
 * Applies one batch in order (design 0005 §5.1). A `reset` replaces everything and its `seq`
 * becomes the new base, whatever the state held before: props reach the DOM in order, so a stale
 * reset cannot follow newer batches, and a new batcher starts again from seq 1. Any other batch is
 * applied only when its `seq` is the state's plus one; an older, repeated or skipped one reports
 * that a reset is needed.
 */
export function applyFeed(state: FeedState, batch: TranscriptFeed): FeedResult {
  if (batch.reset !== undefined) {
    return {
      applied: true,
      state: {
        items: [...batch.reset],
        seq: batch.seq,
        hasEarlier: batch.hasEarlier ?? state.hasEarlier
      }
    }
  }
  if (batch.seq !== state.seq + 1) return { applied: false }
  return {
    applied: true,
    state: {
      items: patchItems(state.items, batch),
      seq: batch.seq,
      hasEarlier: batch.hasEarlier ?? state.hasEarlier
    }
  }
}

/**
 * The items with the batch's remove and upsert applied, then reordered by `order` when it carries
 * one. A malformed batch never loses an item: ids the order does not name stay after the named ones.
 */
function patchItems(items: readonly TranscriptItem[], batch: TranscriptFeed): TranscriptItem[] {
  const removed = new Set(batch.remove ?? [])
  const upserts = new Map((batch.upsert ?? []).map(item => [item.id, item]))

  const patched: TranscriptItem[] = []
  const seen = new Set<ItemId>()
  for (const item of items) {
    if (seen.has(item.id) || removed.has(item.id)) continue
    patched.push(upserts.get(item.id) ?? item)
    seen.add(item.id)
  }
  for (const item of batch.upsert ?? []) {
    if (seen.has(item.id) || removed.has(item.id)) continue
    patched.push(item)
    seen.add(item.id)
  }
  if (batch.order === undefined) return patched

  const byId = new Map(patched.map(item => [item.id, item]))
  const ordered: TranscriptItem[] = []
  const placed = new Set<ItemId>()
  for (const id of batch.order) {
    const item = byId.get(id)
    if (item === undefined || placed.has(id)) continue
    ordered.push(item)
    placed.add(id)
  }
  for (const item of patched) {
    if (placed.has(item.id)) continue
    ordered.push(item)
    placed.add(item.id)
  }
  return ordered
}
