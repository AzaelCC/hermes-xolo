// Design 0004 §4.3–§4.5: one list of sessions read a page at a time. The session list holds two of
// these, so each has its own pages, generation and failures, and neither touches the other's.
import type { SessionRow } from '@xolo/data'
import { compareRows } from './session-row'

export interface PagedRowsState {
  /** Undefined until the cache or the host answered. */
  rows?: SessionRow[]
  source?: 'cache' | 'host'
  refreshing: boolean
  /** The last refresh failed; the rows shown, if any, are older. */
  failed: boolean
  loadingMore: boolean
  /** The next page failed; `retryMore` asks again. */
  moreFailed: boolean
  /** The host has no route for this list. */
  unsupported: boolean
}

export const IDLE_ROWS: PagedRowsState = {
  refreshing: false, failed: false, loadingMore: false, moreFailed: false, unsupported: false
}

export interface Page<From> {
  rows: SessionRow[]
  /** Where the next page starts; null at the end. */
  next: From | null
}

export interface FirstPage<From> extends Page<From> {
  /** The oldest row the paged feed itself returned, which may not be the last of `rows`. */
  boundary?: SessionRow
  /** Rows the later pages may not list, and so may not drop. */
  pinned?: string[]
}

export interface PageSource<From> {
  first(): Promise<FirstPage<From>>
  after(from: From): Promise<Page<From>>
  /** The request never got through: ask again when the connection next opens. */
  offline(error: unknown): boolean
  /** The host does not have this list at all. */
  missing?(error: unknown): boolean
  /** A row the pages had read left the feed, for one that pages by position. */
  back?(from: From): From
}

interface Target {
  /** False while the connection is not open. */
  ready(): boolean
  read(): PagedRowsState
  /** Drops the change once the list is no longer the one shown. */
  write(next: Partial<PagedRowsState>): void
  /** False once the list is no longer the one shown: its late answers change and store nothing. */
  shown(): boolean
  /** Keeps what the host answered for the next start. */
  save(rows: SessionRow[]): void
}

/** The next page is asked for once a row this close to the end is on screen (design 0004 §4.3). */
export const LOAD_AHEAD_ROWS = 10

/** One row per id, the earlier argument winning, in list order. */
export function mergeRows(...lists: SessionRow[][]): SessionRow[] {
  const byId = new Map<string, SessionRow>()
  for (const list of lists) {
    for (const row of list) if (!byId.has(row.sessionId)) byId.set(row.sessionId, row)
  }
  return [...byId.values()].sort(compareRows)
}

export function createPagedRows<From>(source: PageSource<From>, list: Target, cacheRows: number) {
  /** Bumped by every reload: a page asked for before it would append stale rows. */
  let pages = 0
  /** A read is owed: asked for while the connection was not open, or cut off by it. */
  let wanted = true
  let inFlight: Promise<void> | undefined
  /** Where the feed goes on; null at its end, and before the host first answered. */
  let cursor: From | null = null
  /**
   * The oldest row the pages read since the last reload reach. Rows after it are from before that
   * reload and stay until a page covers them again (design 0004 §4.4).
   */
  let covered: SessionRow | undefined
  let pinned = new Set<string>()
  /** The last row reported on screen. */
  let reached: string | undefined

  function missing(error: unknown): boolean {
    if (!source.missing?.(error)) return false
    // A page still under way must not bring rows back.
    ++pages
    cursor = null
    covered = undefined
    list.write({ rows: [], source: 'host', unsupported: true, failed: false, loadingMore: false, moreFailed: false })
    list.save([])
    return true
  }

  async function fetchFirst(): Promise<void> {
    if (!list.ready()) {
      wanted = true
      return
    }
    wanted = false
    list.write({ refreshing: true })
    try {
      const first = await source.first()
      if (!list.shown()) return
      ++pages
      const { boundary, next } = first
      // Older rows already loaded stay, unless the host's answer is the whole list.
      const older = next !== null && boundary
        ? (list.read().rows ?? []).filter(row => compareRows(row, boundary) > 0)
        : []
      const rows = mergeRows(first.rows, older)
      cursor = next
      covered = boundary
      pinned = new Set(first.pinned)
      list.write({
        rows, source: 'host', unsupported: false, failed: false, loadingMore: false, moreFailed: false
      })
      list.save(rows)
    } catch (error) {
      if (!list.shown() || missing(error)) return
      if (source.offline(error)) wanted = true
      list.write({ failed: true })
    } finally {
      list.write({ refreshing: false })
    }
  }

  async function fetchPage(from: From): Promise<void> {
    if (!list.ready()) return
    const asked = pages
    list.write({ loadingMore: true, moreFailed: false })
    try {
      const page = await source.after(from)
      if (asked !== pages || !list.shown()) return
      const { next } = page
      const sorted = [...page.rows].sort(compareRows)
      const before = covered
      const boundary = sorted.at(-1) ?? before
      const held = list.read().rows ?? []
      // A row this page reaches past and does not have was deleted or moved: it goes. At the end of
      // the feed, so does every older row no page had.
      const kept = held.filter(row => pinned.has(row.sessionId) ||
        (before !== undefined && compareRows(row, before) <= 0) ||
        (next !== null && boundary !== undefined && compareRows(row, boundary) > 0))
      const rows = mergeRows(sorted, kept)
      // A cursor that does not move would ask for the same page for ever.
      cursor = next === from ? null : next
      covered = boundary
      list.write({ rows, loadingMore: false })
      if (held.length < cacheRows) list.save(rows)
    } catch (error) {
      if (asked !== pages || !list.shown() || missing(error)) return
      if (source.offline(error)) wanted = true
      list.write({ loadingMore: false, moreFailed: true })
      return
    }
    loadIfReached()
  }

  /** The next page, unless one is under way or the last one failed. */
  function loadMore(): Promise<void> {
    const { loadingMore, moreFailed } = list.read()
    if (cursor === null || loadingMore || moreFailed) return Promise.resolve()
    return fetchPage(cursor)
  }

  function loadIfReached(): void {
    if (!list.shown()) return
    const rows = list.read().rows ?? []
    const at = rows.findIndex(row => row.sessionId === reached)
    if (at < 0) return
    const boundary = covered
    const end = boundary ? rows.filter(row => compareRows(row, boundary) <= 0).length - 1 : rows.length - 1
    if (at >= end - LOAD_AHEAD_ROWS) void loadMore()
  }

  function refresh(): Promise<void> {
    if (inFlight) return inFlight
    const running: Promise<void> = fetchFirst().finally(() => {
      if (inFlight !== running) return
      inFlight = undefined
      // The rows on screen may be older ones the reload did not cover.
      loadIfReached()
    })
    inFlight = running
    return running
  }

  return {
    refresh,

    /** The connection is open: makes the read that is owed, if one is. */
    resume(): void {
      if (wanted && list.ready()) void refresh()
    },

    /** A row is on screen: near the end, the next page loads. */
    reach(sessionId: string): void {
      reached = sessionId
      loadIfReached()
    },

    retryMore(): Promise<void> {
      list.write({ moreFailed: false })
      return loadMore()
    },

    /** Replaces or adds a row the host has just answered with. A list not read yet stays unread. */
    put(row: SessionRow): void {
      const { rows, unsupported } = list.read()
      if (!rows || unsupported) return
      list.write({ rows: mergeRows([row], rows) })
    },

    /** A row left this list on the host. */
    drop(sessionId: string): void {
      pinned.delete(sessionId)
      const { rows } = list.read()
      const gone = rows?.find(row => row.sessionId === sessionId)
      if (!rows || !gone) return
      if (source.back && cursor !== null && covered && compareRows(gone, covered) <= 0) {
        cursor = source.back(cursor)
      }
      list.write({ rows: rows.filter(row => row !== gone) })
    }
  }
}

export type PagedRows = ReturnType<typeof createPagedRows>
