import { expect, it } from 'vitest'
import {
  applyFeed,
  createFeedBatcher,
  EMPTY_FEED_STATE,
  type FeedBatcher,
  type FeedState,
  type TranscriptFeed
} from './feed'
import type { TurnItem, UserItem } from './model'

/** A batcher whose frames the test runs by hand, and the batches it has emitted. */
interface Harness {
  batcher: FeedBatcher
  batches: TranscriptFeed[]
  /** Runs the frames the batcher asked for, as `requestAnimationFrame` would. */
  runFrame(): void
  pendingFrames(): number
}

function harness(hasEarlier = false): Harness {
  const batches: TranscriptFeed[] = []
  let frames: Array<() => void> = []
  const batcher = createFeedBatcher({
    schedule: callback => frames.push(callback),
    emit: batch => batches.push(batch),
    hasEarlier
  })
  return {
    batcher,
    batches,
    runFrame() {
      const due = frames
      frames = []
      for (const callback of due) callback()
    },
    pendingFrames: () => frames.length
  }
}

const user = (id: string, text = id): UserItem => ({ kind: 'user', id, text, ordinal: 0 })

const users = (...ids: string[]): UserItem[] => ids.map(id => user(id))

/** Applies a batch the test expects to be in order, and returns the state. */
function apply(state: FeedState, batch: TranscriptFeed): FeedState {
  const result = applyFeed(state, batch)
  expect(result.applied).toBe(true)
  return result.applied ? result.state : state
}

it('sends the first batch as a reset holding everything', () => {
  const { batcher, batches, runFrame, pendingFrames } = harness()
  const items = users('a', 'b')

  batcher.update(items)
  expect(pendingFrames()).toBe(1)
  expect(batches).toEqual([])
  runFrame()

  expect(batches).toEqual([{ seq: 1, reset: items, hasEarlier: false }])
  const state = apply(EMPTY_FEED_STATE, batches[0] as TranscriptFeed)
  expect(state).toEqual({ items, seq: 1, hasEarlier: false })
})

it('holds one upserted turn item and no order while a reply streams', () => {
  const { batcher, batches, runFrame } = harness()
  const message = user('u:1', 'Please')
  batcher.update([message])
  runFrame()
  let state = apply(EMPTY_FEED_STATE, batches[0] as TranscriptFeed)

  const turn: TurnItem = { kind: 'turn', id: 'u:1/turn/0', state: 'running', parts: [], rowIds: [] }
  batcher.update([message, turn])
  runFrame()
  let batch = batches[1] as TranscriptFeed
  expect(batch.upsert).toEqual([turn])
  expect(batch.order).toBeUndefined()
  state = apply(state, batch)

  const grown: TurnItem = {
    ...turn,
    parts: [{ kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'Hello', streaming: true }]
  }
  batcher.update([message, grown])
  runFrame()
  batch = batches[2] as TranscriptFeed
  expect(batch.upsert).toEqual([grown])
  expect(batch.remove).toBeUndefined()
  expect(batch.order).toBeUndefined()
  state = apply(state, batch)

  expect(state.items).toEqual([message, grown])
  expect(batches).toHaveLength(3)
})

it('sends order only when the changes cannot rebuild the order', () => {
  const orderOf = (batch: TranscriptFeed): readonly string[] | undefined => batch.order

  const cases: Array<{
    name: string
    before: string[]
    after: string[]
    /** The id whose object the case replaces, to exercise an upsert. */
    changed?: string
    order?: string[]
  }> = [
    { name: 'appends at the end', before: ['a', 'b'], after: ['a', 'b', 'c'] },
    { name: 'removes one in the middle', before: ['a', 'b', 'c'], after: ['a', 'c'] },
    { name: 'changes one in place', before: ['a', 'b'], after: ['a', 'b'], changed: 'b' },
    { name: 'replaces every item', before: ['a', 'b'], after: ['x', 'y'] },
    { name: 'inserts one in the middle', before: ['a', 'b'], after: ['a', 'x', 'b'], order: ['a', 'x', 'b'] },
    {
      name: 'removes one and inserts another at its place',
      before: ['a', 'b', 'c'],
      after: ['a', 'x', 'c'],
      order: ['a', 'x', 'c']
    },
    { name: 'moves one to the front', before: ['a', 'b', 'c'], after: ['c', 'a', 'b'], order: ['c', 'a', 'b'] }
  ]

  for (const testCase of cases) {
    const { batcher, batches, runFrame } = harness()
    const before = users(...testCase.before)
    batcher.update(before)
    runFrame()
    let state = apply(EMPTY_FEED_STATE, batches[0] as TranscriptFeed)

    const after = testCase.after.map(id => {
      const known = before.find(item => item.id === id)
      if (known !== undefined && id === testCase.changed) return user(id, `${id}!`)
      return known ?? user(id)
    })
    batcher.update(after)
    runFrame()

    const batch = batches[1] as TranscriptFeed
    expect(orderOf(batch), testCase.name).toEqual(testCase.order)
    state = apply(state, batch)
    expect(state.items, testCase.name).toEqual(after)
  }
})

it('asks for a reset after a lost batch, and takes the reset batch that follows', () => {
  const { batcher, batches, runFrame } = harness()
  const first = user('a')
  batcher.update([first])
  runFrame()
  const state = apply(EMPTY_FEED_STATE, batches[0] as TranscriptFeed)

  const second = user('b')
  batcher.update([first, second])
  runFrame()
  // The DOM never sees this one.
  const lost = batches[1] as TranscriptFeed
  expect(lost.upsert).toEqual([second])

  const third = user('c')
  batcher.update([first, second, third])
  runFrame()
  const late = batches[2] as TranscriptFeed
  expect(applyFeed(state, late)).toEqual({ applied: false })

  batcher.reset()
  runFrame()
  const reset = batches[3] as TranscriptFeed
  expect(reset.seq).toBe(late.seq + 1)
  expect(reset).toEqual({ seq: reset.seq, reset: [first, second, third], hasEarlier: false })

  const recovered = apply(state, reset)
  expect(recovered.items).toEqual([first, second, third])
  expect(recovered.seq).toBe(reset.seq)

  // The stream carries on from the reset batch's seq.
  const fourth = user('d')
  batcher.update([first, second, third, fourth])
  runFrame()
  const after = batches[4] as TranscriptFeed
  expect(after.seq).toBe(reset.seq + 1)
  expect(apply(recovered, after).items).toEqual([first, second, third, fourth])
})

it('asks for a reset when a batch arrives twice', () => {
  const { batcher, batches, runFrame } = harness()
  const a = user('a')
  const b = user('b')
  batcher.update([a])
  runFrame()
  batcher.update([a, b])
  runFrame()
  let state = apply(EMPTY_FEED_STATE, batches[0] as TranscriptFeed)
  const batch = batches[1] as TranscriptFeed
  state = apply(state, batch)

  expect(applyFeed(state, batch)).toEqual({ applied: false })
})

it('takes a reset from a batcher that starts again from seq 1', () => {
  // #90 may build a new batcher while the DOM component stays mounted, so a reset's seq can be
  // lower than the state's; it replaces everything and becomes the new base.
  const first = harness()
  first.batcher.update(users('a'))
  first.runFrame()
  let state = apply(EMPTY_FEED_STATE, first.batches[0] as TranscriptFeed)
  for (let step = 0; step < 5; step++) {
    first.batcher.update(users('a', `b${step}`))
    first.runFrame()
    state = apply(state, first.batches[first.batches.length - 1] as TranscriptFeed)
  }
  expect(state.seq).toBe(6)

  const second = harness()
  second.batcher.update(users('z'))
  second.runFrame()
  const reset = second.batches[0] as TranscriptFeed
  expect(reset).toEqual({ seq: 1, reset: users('z'), hasEarlier: false })

  const restarted = apply(state, reset)
  expect(restarted.items).toEqual(users('z'))
  expect(restarted.seq).toBe(1)

  second.batcher.update(users('z', 'y'))
  second.runFrame()
  const next = apply(restarted, second.batches[1] as TranscriptFeed)
  expect(next.items.map(item => item.id)).toEqual(['z', 'y'])
})

it('coalesces several changes within one frame into one batch', () => {
  const { batcher, batches, runFrame, pendingFrames } = harness()
  const a = user('a')
  batcher.update([a])
  runFrame()
  const state = apply(EMPTY_FEED_STATE, batches[0] as TranscriptFeed)

  const b = user('b')
  const c = user('c')
  const d = user('d')
  batcher.update([a, b])
  batcher.update([a, b, c])
  batcher.update([a, b, c, d])
  expect(pendingFrames()).toBe(1)
  runFrame()

  expect(batches).toHaveLength(2)
  const batch = batches[1] as TranscriptFeed
  expect(batch.upsert).toEqual([b, c, d])
  expect(batch.order).toBeUndefined()
  expect(apply(state, batch).items).toEqual([a, b, c, d])
})

it('sends no batch for a list that changed nothing, and never repeats a seq', () => {
  const { batcher, batches, runFrame, pendingFrames } = harness()
  const items = users('a')
  batcher.update(items)
  runFrame()

  batcher.update(items)
  expect(pendingFrames()).toBe(0)
  batcher.update([...items])
  runFrame()
  expect(batches).toHaveLength(1)

  batcher.update(users('a', 'b'))
  runFrame()
  expect(batches.map(batch => batch.seq)).toEqual([1, 2])
})

it('passes hasEarlier through when it changes, and keeps it otherwise', () => {
  const { batcher, batches, runFrame } = harness()
  const a = user('a')
  batcher.update([a])
  runFrame()
  expect(batches[0]).toEqual({ seq: 1, reset: [a], hasEarlier: false })

  batcher.update([a], true)
  runFrame()
  expect(batches[1]).toEqual({ seq: 2, hasEarlier: true })

  const b = user('b')
  batcher.update([a, b])
  runFrame()
  expect(batches[2]?.hasEarlier).toBeUndefined()

  batcher.update([a, b], false)
  runFrame()
  expect(batches[3]).toEqual({ seq: 4, hasEarlier: false })

  let state = apply(EMPTY_FEED_STATE, batches[0] as TranscriptFeed)
  for (const batch of batches.slice(1)) state = apply(state, batch)
  expect(state.hasEarlier).toBe(false)
})

/** A small deterministic PRNG (mulberry32), so a failing sequence is reproducible. */
function randomFrom(seed: number): () => number {
  let value = seed
  return () => {
    value += 0x6d2b79f5
    let mixed = value
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/** One random change to a list: an insert, a removal, an update or a move. */
function mutate(
  random: () => number,
  items: readonly UserItem[],
  fresh: () => UserItem
): UserItem[] {
  const next = items.slice()
  const roll = random()
  if (next.length === 0 || roll < 0.35) {
    next.splice(Math.floor(random() * (next.length + 1)), 0, fresh())
  } else if (roll < 0.55) {
    next.splice(Math.floor(random() * next.length), 1)
  } else if (roll < 0.8 || next.length < 2) {
    const at = Math.floor(random() * next.length)
    const item = next[at]
    if (item !== undefined) next[at] = { ...item, text: `${item.text}!` }
  } else {
    const from = Math.floor(random() * next.length)
    const [moved] = next.splice(from, 1)
    // A move that keeps the place would change nothing, and the feed sends no batch for that.
    const to = Math.floor(random() * next.length)
    if (moved !== undefined) next.splice(to === from ? (to + 1) % (next.length + 1) : to, 0, moved)
  }
  return next
}

it('rebuilds the items from the batches of any sequence of states', () => {
  const random = randomFrom(88)
  for (let run = 0; run < 40; run++) {
    const { batcher, batches, runFrame } = harness()
    let state = EMPTY_FEED_STATE
    let items: UserItem[] = []
    let id = 0
    const fresh = (): UserItem => user(`u${id++}`)

    for (let step = 0; step < 30; step++) {
      // One to three changes before the frame, so a batch combines them, as several events in one
      // frame do.
      const rounds = 1 + Math.floor(random() * 3)
      for (let round = 0; round < rounds; round++) items = mutate(random, items, fresh)
      batcher.update(items)
      runFrame()

      // A frame with no net change sends no batch; one that did change sends exactly one.
      const batch = batches.shift()
      expect(batches, `run ${run}, step ${step}`).toHaveLength(0)
      if (batch !== undefined) state = apply(state, batch)
      expect(state.items, `run ${run}, step ${step}`).toEqual(items)
    }
    expect(state.items).toEqual(items)
  }
})
