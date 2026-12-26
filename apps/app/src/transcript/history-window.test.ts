import type { TranscriptMessage } from '@xolo/hermes-client/gateway'
import { expect, it } from 'vitest'
import { itemsFromHistory } from './history'
import {
  createHistoryWindow,
  HISTORY_PAGE_SIZE,
  LOAD_EARLIER_FAILED,
  LOAD_LATEST_FAILED,
  type HistoryPageParams,
  type HistoryRequest
} from './history-window'

const user = (row_id: number, text = `user ${row_id}`): TranscriptMessage => ({
  role: 'user',
  text,
  row_id
})

const assistant = (row_id: number, text = `reply ${row_id}`): TranscriptMessage => ({
  role: 'assistant',
  text,
  row_id
})

const syntheticUser = (row_id: number): TranscriptMessage => ({
  role: 'user',
  text: `synthetic ${row_id}`,
  display_kind: 'process_complete',
  row_id
})

const compaction = (row_id: number): TranscriptMessage => ({
  role: 'system',
  text: 'A summary.',
  row_kind: 'compaction',
  row_id
})

interface Answer {
  rows: TranscriptMessage[]
  next_cursor: string | null
  reset?: boolean
}

const page = (
  rows: TranscriptMessage[],
  next_cursor: string | null,
  reset = false
): Answer => ({ rows, next_cursor, reset })

function setup(answer: (params: HistoryPageParams, call: number) => unknown | Promise<unknown>) {
  const calls: Array<{ method: string; params: HistoryPageParams }> = []
  const request: HistoryRequest = async (method, params) => {
    calls.push({ method, params })
    return answer(params, calls.length)
  }
  const window = createHistoryWindow({ sessionId: 's1', request })
  return { window, calls }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { promise, resolve, reject }
}

it('reads the newest page, sorts by row_id and holds back rows above its first user row', async () => {
  const { window, calls } = setup(() =>
    page(
      [assistant(40), compaction(25), assistant(10), user(30)],
      'c1'
    )
  )

  await window.readNewest()

  expect(calls).toEqual([
    {
      method: 'session.transcript',
      params: { session_id: 's1', order: 'latest', limit: HISTORY_PAGE_SIZE }
    }
  ])
  expect(window.rows.map(row => row.row_id)).toEqual([30, 40])
  expect(window.firstOrdinal).toBe(0)
  expect(window.hasEarlier).toBe(true)
})

it('does not let a synthetic user row anchor the window or take an ordinal', async () => {
  const { window } = setup(() => page([syntheticUser(20), user(30), assistant(40)], 'c1'))

  await window.readNewest()

  expect(window.rows.map(row => row.row_id)).toEqual([30, 40])
  expect(window.firstOrdinal).toBe(0)
})

it('exposes a split turn only once the page above arrives, without renaming its turn', async () => {
  let call = 0
  const { window, calls } = setup(() => {
    call += 1
    return call === 1
      ? page([assistant(5, 'answer B'), user(6, 'C'), assistant(7, 'answer C')], 'c1')
      : page([user(1, 'A'), assistant(2), assistant(3), user(4, 'B')], null)
  })

  await window.readNewest()
  expect(window.rows.map(row => row.row_id)).toEqual([6, 7])
  const before = itemsFromHistory(window.rows, { firstOrdinal: window.firstOrdinal })
  expect(before[1]).toMatchObject({ id: 'u:6/turn/0', rowIds: [7] })

  await window.loadEarlier()

  expect(calls[1]?.params.cursor).toBe('c1')
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 3, 4, 5, 6, 7])
  expect(window.hasEarlier).toBe(false)
  const after = itemsFromHistory(window.rows, { firstOrdinal: window.firstOrdinal })
  expect(after.find(item => item.kind === 'turn' && item.id === 'u:4/turn/0')).toMatchObject({
    rowIds: [5]
  })
  expect(after.find(item => item.id === 'u:6/turn/0')).toMatchObject({ rowIds: [7] })
})

it('holds back the whole newest page and loads on through pages with no user row', async () => {
  const { window, calls } = setup((params, call) => {
    if (call === 1) return page([assistant(10), assistant(11)], 'c1')
    if (call === 2) return page([assistant(8), assistant(9)], 'c2')
    expect(params.cursor).toBe('c2')
    return page([user(1), assistant(2)], null)
  })

  await window.readNewest()

  expect(calls.map(call => call.params.cursor)).toEqual([undefined, 'c1', 'c2'])
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 8, 9, 10, 11])
  expect(window.hasEarlier).toBe(false)
  expect(window.firstOrdinal).toBe(0)
})

it('loads on through an earlier page with no user row during loadEarlier', async () => {
  const { window, calls } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(11)], 'c1')
    if (call === 2) return page([assistant(8), assistant(9)], 'c2')
    return page([user(1), assistant(2)], null)
  })

  await window.readNewest()
  await window.loadEarlier()

  expect(calls.map(call => call.params.cursor)).toEqual([undefined, 'c1', 'c2'])
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 8, 9, 10, 11])
  expect(window.hasEarlier).toBe(false)
})

it('keeps each user row ordinal the same as earlier pages load, and moves firstOrdinal down', async () => {
  const { window } = setup((_params, call) => {
    if (call === 3) return page([user(1), assistant(2)], null)
    return call === 1
      ? page([user(30), user(10), user(20)], 'c1')
      : page([user(8), user(5)], 'c2')
  })

  await window.readNewest()
  expect(window.firstOrdinal).toBe(0)
  expect(window.rows.map(row => row.row_id)).toEqual([10, 20, 30])

  await window.loadEarlier()
  expect(window.firstOrdinal).toBe(-2)
  expect(window.rows.map(row => row.row_id)).toEqual([5, 8, 10, 20, 30])

  await window.loadEarlier()
  expect(window.firstOrdinal).toBe(-3)
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 5, 8, 10, 20, 30])

  const ordinals = itemsFromHistory(window.rows, { firstOrdinal: window.firstOrdinal })
    .filter(item => item.kind === 'user')
    .map(item => ({ id: item.id, ordinal: item.ordinal }))
  expect(ordinals).toEqual([
    { id: 'u:1', ordinal: -3 },
    { id: 'u:5', ordinal: -2 },
    { id: 'u:8', ordinal: -1 },
    { id: 'u:10', ordinal: 0 },
    { id: 'u:20', ordinal: 1 },
    { id: 'u:30', ordinal: 2 }
  ])
})

it('empties the window on reset and reads the newest page again, starting ordinals over', async () => {
  let duringReset: readonly TranscriptMessage[] = []
  let earlierAtReset = true
  const { window, calls } = setup((_params, call) => {
    if (call === 1) return page([user(10), user(20)], 'c1')
    if (call === 2) return page([], null, true)
    duringReset = window.rows
    earlierAtReset = window.hasEarlier
    return page([user(100), user(110)], 'c2')
  })

  await window.readNewest()
  await window.loadEarlier()

  expect(duringReset).toEqual([])
  expect(earlierAtReset).toBe(false)
  expect(calls).toHaveLength(3)
  expect(calls[2]?.params).toEqual({
    session_id: 's1',
    order: 'latest',
    limit: HISTORY_PAGE_SIZE
  })
  expect(window.rows.map(row => row.row_id)).toEqual([100, 110])
  expect(window.firstOrdinal).toBe(0)
  expect(window.hasEarlier).toBe(true)
})

it('splices newer rows from the page’s first row_id, replacing from there and keeping ordinals', async () => {
  const { window, calls } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(20), user(30), assistant(40)], 'c1')
    if (call === 2) {
      return page([user(30, 'edited'), assistant(40), user(50), assistant(60)], 'c2')
    }
    return page([user(1), assistant(2)], null)
  })

  await window.readNewest()
  await window.readNewest()

  expect(calls[1]?.params).toEqual({
    session_id: 's1',
    order: 'latest',
    limit: HISTORY_PAGE_SIZE
  })
  expect(window.rows.map(row => row.row_id)).toEqual([10, 20, 30, 40, 50, 60])
  expect(window.rows.find(row => row.row_id === 30)).toMatchObject({ text: 'edited' })
  expect(window.firstOrdinal).toBe(0)

  const ordinals = itemsFromHistory(window.rows, { firstOrdinal: window.firstOrdinal })
    .filter(item => item.kind === 'user')
    .map(item => ({ id: item.id, ordinal: item.ordinal }))
  expect(ordinals).toEqual([
    { id: 'u:10', ordinal: 0 },
    { id: 'u:30', ordinal: 1 },
    { id: 'u:50', ordinal: 2 }
  ])
  expect(window.hasEarlier).toBe(true)

  // The kept rows still have the old earlier-page cursor.
  await window.loadEarlier()
  expect(calls[2]?.params.cursor).toBe('c1')
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 10, 20, 30, 40, 50, 60])
})

it('keeps hasEarlier false after a splice when the window already reached the start', async () => {
  const { window } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(20)], null)
    return page([assistant(20), user(30), assistant(40)], null)
  })

  await window.readNewest()
  await window.readNewest()

  expect(window.rows.map(row => row.row_id)).toEqual([10, 20, 30, 40])
  expect(window.hasEarlier).toBe(false)
})

it('starts over from the newest page when it does not reach the window’s newest row', async () => {
  const { window, calls } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(20), user(30), assistant(40)], 'c1')
    if (call === 2) return page([user(1), assistant(2)], null)
    if (call === 3) return page([user(50), assistant(60)], 'c2')
    return page([user(40), assistant(45)], null)
  })

  await window.readNewest()
  await window.loadEarlier()
  expect(window.firstOrdinal).toBe(-1)
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 10, 20, 30, 40])

  await window.readNewest()

  expect(window.rows.map(row => row.row_id)).toEqual([50, 60])
  expect(window.firstOrdinal).toBe(0)
  expect(window.hasEarlier).toBe(true)

  await window.loadEarlier()
  expect(calls[3]?.params.cursor).toBe('c2')
  expect(window.rows.map(row => row.row_id)).toEqual([40, 45, 50, 60])
})

it('waits for an in-flight loadEarlier instead of loading two pages at once', async () => {
  const pending = deferred<Answer>()
  const { window, calls } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(11)], 'c1')
    return pending.promise
  })

  await window.readNewest()
  const first = window.loadEarlier()
  const second = window.loadEarlier()
  expect(calls).toHaveLength(2)

  pending.resolve(page([user(1), assistant(2)], null))
  await Promise.all([first, second])

  expect(calls).toHaveLength(2)
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 10, 11])
  expect(window.hasEarlier).toBe(false)
})

it('runs a queued readNewest after a loadEarlier fails instead of dropping it', async () => {
  const pending = deferred<Answer>()
  const { window, calls } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(11)], 'c1')
    if (call === 2) return pending.promise
    return page([user(10), assistant(11), user(12), assistant(13)], 'c2')
  })

  await window.readNewest()
  const earlier = window.loadEarlier()
  const newest = window.readNewest()
  expect(calls).toHaveLength(2)

  pending.reject(new Error('offline'))
  await expect(earlier).rejects.toThrow(LOAD_EARLIER_FAILED)
  await expect(newest).resolves.toBeUndefined()

  expect(calls).toHaveLength(3)
  expect(calls[2]?.params).toEqual({
    session_id: 's1',
    order: 'latest',
    limit: HISTORY_PAGE_SIZE
  })
  expect(window.rows.map(row => row.row_id)).toEqual([10, 11, 12, 13])
})

it('runs a queued loadEarlier after a readNewest fails instead of dropping it', async () => {
  const pending = deferred<Answer>()
  const { window, calls } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(11)], 'c1')
    if (call === 2) return pending.promise
    return page([user(1), assistant(2)], null)
  })

  await window.readNewest()
  const newest = window.readNewest()
  const earlier = window.loadEarlier()
  expect(calls).toHaveLength(2)

  pending.reject(new Error('offline'))
  await expect(newest).rejects.toThrow(LOAD_LATEST_FAILED)
  await expect(earlier).resolves.toBeUndefined()

  expect(calls).toHaveLength(3)
  expect(calls[2]?.params.cursor).toBe('c1')
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 10, 11])
  expect(window.hasEarlier).toBe(false)
})

it('reports a latest failure when a reset’s newest read fails', async () => {
  const { window } = setup((_params, call) => {
    if (call === 1) return page([user(10), user(20)], 'c1')
    if (call === 2) return page([], null, true)
    throw new Error('offline')
  })

  await window.readNewest()
  await expect(window.loadEarlier()).rejects.toThrow(LOAD_LATEST_FAILED)
  expect(window.rows).toEqual([])
  expect(window.hasEarlier).toBe(false)
})

it('rejects a failed page with the fixed message and leaves hasEarlier true for Retry', async () => {
  const { window, calls } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(11)], 'c1')
    if (call === 2) throw new Error('offline')
    return page([user(1), assistant(2)], null)
  })

  await window.readNewest()
  await expect(window.loadEarlier()).rejects.toThrow(LOAD_EARLIER_FAILED)
  expect(window.hasEarlier).toBe(true)
  expect(window.rows.map(row => row.row_id)).toEqual([10, 11])

  await window.loadEarlier()
  expect(calls[2]?.params.cursor).toBe('c1')
  expect(window.rows.map(row => row.row_id)).toEqual([1, 2, 10, 11])
  expect(window.hasEarlier).toBe(false)
})

it('does nothing in loadEarlier once the start has been reached', async () => {
  const { window, calls } = setup(() => page([user(1), assistant(2)], null))

  await window.readNewest()
  await window.loadEarlier()

  expect(calls).toHaveLength(1)
  expect(window.hasEarlier).toBe(false)
})

it('rejects a failed newest read with the fixed message and keeps the loaded window', async () => {
  const { window } = setup((_params, call) => {
    if (call === 1) return page([user(10), assistant(20)], 'c1')
    throw new Error('offline')
  })

  await window.readNewest()
  await expect(window.readNewest()).rejects.toThrow(LOAD_LATEST_FAILED)
  expect(window.rows.map(row => row.row_id)).toEqual([10, 20])
  expect(window.hasEarlier).toBe(true)
})
