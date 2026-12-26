// The loaded history window of an open session (design 0004 §8, design 0005 §11.1). Pure and
// platform-free: the gateway call is passed in, so tests answer it with fakes.

import type { TranscriptMessage } from '@xolo/hermes-client/gateway'
import { isRecord } from './guards'
import { isHumanUserRow } from './history'

export const HISTORY_PAGE_SIZE = 100
export const LOAD_EARLIER_FAILED = "Couldn't load earlier messages."
export const LOAD_LATEST_FAILED = "Couldn't load the latest."

/** Design 0005 §11.1: what the transcript reads from the loaded history. */
export interface HistorySource {
  /** The loaded window, oldest first; it starts at a user row or the session's first row. */
  rows: readonly TranscriptMessage[]
  /** The ordinal of the window's first user row (design 0004 §8.3). */
  firstOrdinal: number
  hasEarlier: boolean
  loadEarlier(): Promise<void>
  savedAt?: number
}

export interface HistoryPageParams {
  session_id: string
  order: 'latest'
  limit: number
  cursor?: string
}

/** The one gateway call the window makes, injected so the window stays pure. */
export type HistoryRequest = (
  method: 'session.transcript',
  params: HistoryPageParams
) => Promise<unknown>

export interface HistoryWindowOptions {
  sessionId: string
  request: HistoryRequest
}

export interface HistoryWindow extends HistorySource {
  /** Reads the newest page on open (§8.1) and again after a turn or reconnect (§8.4). */
  readNewest(): Promise<void>
}

type WindowRow = TranscriptMessage & { row_id: number }

interface HistoryState {
  loaded: Map<number, WindowRow>
  ordinals: Map<number, number>
  nextCursor: string | null
}

interface Page {
  rows: WindowRow[]
  nextCursor: string | null
  reset: boolean
}

type LoadKind = 'earlier' | 'newest'

interface InFlight {
  kind: LoadKind
  token: number
  promise: Promise<void>
}

function emptyState(): HistoryState {
  return { loaded: new Map(), ordinals: new Map(), nextCursor: null }
}

function cloneState(state: HistoryState): HistoryState {
  return {
    loaded: new Map(state.loaded),
    ordinals: new Map(state.ordinals),
    nextCursor: state.nextCursor
  }
}

function isWindowRow(value: unknown): value is WindowRow {
  return (
    isRecord(value) &&
    typeof value.role === 'string' &&
    typeof value.row_id === 'number' &&
    Number.isInteger(value.row_id) &&
    value.row_id >= 0
  )
}

function readPage(value: unknown): Page {
  const answer = isRecord(value) ? value : {}
  const rows = Array.isArray(answer.rows)
    ? answer.rows.filter(isWindowRow)
    : []
  const next = answer.next_cursor
  return {
    rows,
    nextCursor: typeof next === 'string' && next !== '' ? next : null,
    reset: answer.reset === true
  }
}

/**
 * Assigns ordinals to the loaded human user rows, keeping every row id's existing ordinal.
 * Unknown rows before the first known one count back from it (earlier pages); unknown rows after
 * it count on (newer rows). A window with no known row starts over at 0 (design 0004 §8.3).
 */
function assignUserOrdinals(
  loaded: ReadonlyMap<number, WindowRow>,
  prior: ReadonlyMap<number, number>
): Map<number, number> {
  const userIds = [...loaded.entries()]
    .filter(([, row]) => isHumanUserRow(row))
    .map(([id]) => id)
    .sort((left, right) => left - right)
  const ordinals = new Map<number, number>()
  if (userIds.length === 0) return ordinals

  const firstKnown = userIds.findIndex(id => prior.has(id))
  if (firstKnown === -1) {
    userIds.forEach((id, index) => ordinals.set(id, index))
    return ordinals
  }
  const firstId = userIds[firstKnown]
  if (firstId === undefined) return ordinals
  const firstKnownOrdinal = prior.get(firstId)
  if (firstKnownOrdinal === undefined) return ordinals

  for (let index = 0; index < firstKnown; index++) {
    const id = userIds[index]
    if (id !== undefined) ordinals.set(id, firstKnownOrdinal - (firstKnown - index))
  }
  ordinals.set(firstId, firstKnownOrdinal)

  let running = firstKnownOrdinal
  for (let index = firstKnown + 1; index < userIds.length; index++) {
    const id = userIds[index]
    if (id === undefined) continue
    const known = prior.get(id)
    if (known !== undefined) {
      running = known
      ordinals.set(id, known)
    } else {
      running += 1
      ordinals.set(id, running)
    }
  }
  return ordinals
}

function addOlderRows(state: HistoryState, rows: readonly WindowRow[]): void {
  for (const row of rows) state.loaded.set(row.row_id, row)
  state.ordinals = assignUserOrdinals(state.loaded, state.ordinals)
}

function sortedRows(loaded: ReadonlyMap<number, WindowRow>): WindowRow[] {
  return [...loaded.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, row]) => row)
}

function hasHumanUser(loaded: ReadonlyMap<number, WindowRow>): boolean {
  for (const row of loaded.values()) if (isHumanUserRow(row)) return true
  return false
}

function firstOrdinalOf(
  rows: readonly WindowRow[],
  ordinals: ReadonlyMap<number, number>
): number {
  for (const row of rows) {
    if (!isHumanUserRow(row)) continue
    const ordinal = ordinals.get(row.row_id)
    if (ordinal !== undefined) return ordinal
  }
  return 0
}

export function createHistoryWindow({ sessionId, request }: HistoryWindowOptions): HistoryWindow {
  let current = emptyState()
  let exposed: readonly TranscriptMessage[] = []
  let firstOrdinal = 0
  let inFlight: InFlight | undefined
  let loads = 0

  function commit(next: HistoryState): void {
    current = next
    const all = sortedRows(next.loaded)
    let visible: readonly WindowRow[]
    if (all.length === 0) {
      visible = []
    } else if (next.nextCursor === null) {
      // Reached the session's start: its first row may come before the first user row (§11.1).
      visible = all
    } else {
      const start = all.findIndex(row => isHumanUserRow(row))
      // Above the earliest user row is held back until the earlier page arrives (§8.2).
      visible = start === -1 ? [] : all.slice(start)
    }
    exposed = visible
    firstOrdinal = firstOrdinalOf(visible, next.ordinals)
  }

  async function fetchPage(cursor?: string): Promise<Page> {
    const params: HistoryPageParams = {
      session_id: sessionId,
      order: 'latest',
      limit: HISTORY_PAGE_SIZE
    }
    if (cursor !== undefined) params.cursor = cursor
    return readPage(await request('session.transcript', params))
  }

  /**
   * A reset means the cursor's rows changed shape: drop the window and read the newest page again
   * once. If that newest read fails, the window stays empty and the failure is the newest read's.
   */
  async function freshAfterReset(): Promise<HistoryState> {
    commit(emptyState())
    try {
      return await freshFrom(undefined, false)
    } catch {
      throw new Error(LOAD_LATEST_FAILED)
    }
  }

  /**
   * Reads a newest page from scratch, loading on through pages with no user row. A reset while
   * reading an earlier page drops the window and starts again at the newest page once.
   */
  async function freshFrom(page: Page | undefined, allowReset: boolean): Promise<HistoryState> {
    let nextPage = page ?? await fetchPage()
    if (nextPage.reset && allowReset) {
      // A newest page that reports reset is already the first page; use it without looping.
      return freshAfterReset()
    }
    const state = emptyState()
    for (;;) {
      const pageHasUser = nextPage.rows.some(row => isHumanUserRow(row))
      addOlderRows(state, nextPage.rows)
      state.nextCursor = nextPage.nextCursor
      if (pageHasUser || nextPage.nextCursor === null) return state

      const next = await fetchPage(nextPage.nextCursor)
      if (next.reset) {
        if (!allowReset) throw new Error('history reset')
        return freshAfterReset()
      }
      nextPage = next
    }
  }

  /** A paged window whose kept rows still start after the session's start needs an anchor above. */
  async function fillToUser(state: HistoryState, allowReset: boolean): Promise<HistoryState> {
    while (state.nextCursor !== null && !hasHumanUser(state.loaded)) {
      const nextPage = await fetchPage(state.nextCursor)
      if (nextPage.reset) {
        if (!allowReset) throw new Error('history reset')
        return freshAfterReset()
      }
      const pageHasUser = nextPage.rows.some(row => isHumanUserRow(row))
      addOlderRows(state, nextPage.rows)
      state.nextCursor = nextPage.nextCursor
      if (pageHasUser) break
    }
    return state
  }

  async function spliceNewest(page: Page): Promise<HistoryState> {
    const old = current
    const oldIds = [...old.loaded.keys()]
    if (page.rows.length === 0) {
      const state = emptyState()
      state.nextCursor = page.nextCursor
      return fillToUser(state, true)
    }
    const oldNewest = Math.max(...oldIds)
    const firstNew = Math.min(...page.rows.map(row => row.row_id))
    if (firstNew > oldNewest) {
      // More rows arrived than a page holds: the window starts again from this page (§8.4).
      return freshFrom(page, true)
    }

    const state = cloneState(old)
    for (const id of oldIds) {
      if (id >= firstNew) state.loaded.delete(id)
    }
    for (const row of page.rows) state.loaded.set(row.row_id, row)
    state.ordinals = assignUserOrdinals(state.loaded, old.ordinals)
    // Earlier loaded pages and their cursor stay valid while any row older than the page remains.
    if (!oldIds.some(id => id < firstNew)) state.nextCursor = page.nextCursor
    return fillToUser(state, true)
  }

  async function loadNewest(): Promise<void> {
    try {
      const page = await fetchPage()
      if (page.reset) {
        commit(await freshAfterReset())
        return
      }
      if (current.loaded.size === 0) {
        commit(await freshFrom(page, true))
        return
      }
      commit(await spliceNewest(page))
    } catch {
      throw new Error(LOAD_LATEST_FAILED)
    }
  }

  async function loadEarlierPages(): Promise<void> {
    const cursor = current.nextCursor
    if (cursor === null) return
    let page: Page
    try {
      page = await fetchPage(cursor)
    } catch {
      throw new Error(LOAD_EARLIER_FAILED)
    }
    if (page.reset) {
      commit(await freshAfterReset())
      return
    }
    const draft = cloneState(current)
    for (;;) {
      const pageHasUser = page.rows.some(row => isHumanUserRow(row))
      addOlderRows(draft, page.rows)
      draft.nextCursor = page.nextCursor
      if (pageHasUser || page.nextCursor === null) break

      // A page with no user row has no anchor yet; load on until one arrives or the start does.
      let next: Page
      try {
        next = await fetchPage(page.nextCursor)
      } catch {
        throw new Error(LOAD_EARLIER_FAILED)
      }
      if (next.reset) {
        commit(await freshAfterReset())
        return
      }
      page = next
    }
    commit(draft)
  }

  function loadEarlier(): Promise<void> {
    if (inFlight !== undefined) {
      if (inFlight.kind === 'earlier') return inFlight.promise
      const next = () => loadEarlier()
      // The queued load runs whether the load ahead of it succeeded or failed.
      return inFlight.promise.then(next, next)
    }
    if (current.nextCursor === null) return Promise.resolve()
    const token = ++loads
    const promise = loadEarlierPages().finally(() => {
      if (inFlight?.token === token) inFlight = undefined
    })
    inFlight = { kind: 'earlier', token, promise }
    return promise
  }

  function readNewest(): Promise<void> {
    if (inFlight !== undefined) {
      if (inFlight.kind === 'newest') return inFlight.promise
      const next = () => readNewest()
      // The queued load runs whether the load ahead of it succeeded or failed.
      return inFlight.promise.then(next, next)
    }
    const token = ++loads
    const promise = loadNewest().finally(() => {
      if (inFlight?.token === token) inFlight = undefined
    })
    inFlight = { kind: 'newest', token, promise }
    return promise
  }

  return {
    get rows() { return exposed },
    get firstOrdinal() { return firstOrdinal },
    get hasEarlier() { return current.nextCursor !== null },
    loadEarlier,
    readNewest
  }
}
