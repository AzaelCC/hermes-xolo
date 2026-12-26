// Design 0002 §5.2 and design 0004 §4: a host's sessions, from the cache first, then from
// `session.list` once the connection is open, a page at a time to the oldest one. The first rows
// are cached for the next start.
import type { AppApi, SessionListDocument, SessionRow } from '@xolo/data'
import type { HostId } from '@xolo/hermes-client/host'
import type { ConnectionsStore } from './connections'
import { isNotConnected, type Gateway } from './gateway'
import { compareRows, readSessionList } from './session-row'
import { createStore } from './store'
import { readSessionAnswer } from '../transcript/answer'
import { isRecord } from '../transcript/guards'

export interface SessionListState {
  hostId?: HostId
  /** Undefined until the cache or the host answered. */
  rows?: SessionRow[]
  source?: 'cache' | 'host'
  refreshing: boolean
  /** The last refresh failed; the rows shown, if any, are older. */
  failed: boolean
  loadingMore: boolean
  /** The next page failed; `retryMore` asks again. */
  moreFailed: boolean
}

export const SESSION_PAGE_SIZE = 50
/** The host's largest page. The stored feed leaves out sessions open on the host; this has them. */
export const SESSION_LIVE_LIMIT = 200
/** The next page is asked for once a row this close to the end is on screen (design 0004 §4.3). */
export const LOAD_AHEAD_ROWS = 10
/** Design 0004 §4.7. */
export const CACHED_ROWS = 100

const IDLE = { refreshing: false, failed: false, loadingMore: false, moreFailed: false }

const nextCursor = (answer: unknown): string | null =>
  isRecord(answer) && typeof answer.next_cursor === 'string' && answer.next_cursor ? answer.next_cursor : null

/** One row per id, the earlier argument winning, in list order. */
function merge(...lists: SessionRow[][]): SessionRow[] {
  const byId = new Map<string, SessionRow>()
  for (const list of lists) {
    for (const row of list) if (!byId.has(row.sessionId)) byId.set(row.sessionId, row)
  }
  return [...byId.values()].sort(compareRows)
}

export function createSessionListStore(
  api: AppApi,
  connections: ConnectionsStore,
  options: { randomId: () => string; now?: () => number }
) {
  const { getState, setState, subscribe } = createStore<SessionListState>(IDLE)
  const now = options.now ?? Date.now
  /** Bumped by every show(): answers for an earlier one are dropped. */
  let generation = 0
  /** Bumped by every show() and reload: a page asked for before it would append stale rows. */
  let pages = 0
  /** A refresh was asked for while the connection was not open. */
  let wanted = false
  let inFlight: Promise<void> | undefined
  let profile: string | undefined
  /** Where the stored feed goes on; null at its end, and before the host first answered. */
  let cursor: string | null = null
  /**
   * The oldest row the pages read since the last reload reach. Rows after it are from before that
   * reload and stay until a page covers them again (design 0004 §4.4).
   */
  let covered: SessionRow | undefined
  /** The open sessions of the last reload, which the stored feed may not list. */
  let liveIds = new Set<string>()
  /** The last row reported on screen. */
  let reached: string | undefined

  function patch(shown: number, next: Partial<SessionListState>): void {
    if (shown === generation) setState({ ...getState(), ...next })
  }

  function openGateway(hostId: HostId): Gateway | undefined {
    const gateway = connections.current(hostId)
    return gateway?.state.kind === 'open' ? gateway : undefined
  }

  const listParams = (limit: number) =>
    ({ limit, picker: true, ...(profile === undefined ? {} : { profile }) })

  function cache(hostId: HostId, rows: SessionRow[]): void {
    const document: SessionListDocument = {
      schema: 2, fetchedAt: now(), sessions: rows.slice(0, CACHED_ROWS), archived: []
    }
    // The cache is a convenience: a failed write only costs the next start its instant list.
    void api.sessions.store(hostId, document).catch(() => {})
  }

  async function fetchList(hostId: HostId, shown: number): Promise<void> {
    const gateway = openGateway(hostId)
    if (!gateway) {
      wanted = true
      return
    }
    wanted = false
    patch(shown, { refreshing: true })
    try {
      const answer = await gateway.request('session.list', listParams(SESSION_LIVE_LIMIT))
      const listed = readSessionList(answer)
      let stored: SessionRow[] = []
      let next: string | null = null
      // The canonical gateway's default list omits saved sessions with no live runtime, and its
      // stored feed is the one that pages. The legacy gateway returns its full list without a scope.
      const scoped = isRecord(answer) && answer.scope === 'live'
      if (scoped) {
        const page = await gateway.request('session.list', { ...listParams(SESSION_PAGE_SIZE), scope: 'stored' })
        stored = readSessionList(page).sort(compareRows)
        next = nextCursor(page)
      }
      if (shown !== generation) return
      ++pages
      const first = merge(listed, stored)
      const boundary = stored.at(-1)
      // Older rows already loaded stay, unless the host's answer is the whole list.
      const older = next !== null && boundary
        ? (getState().rows ?? []).filter(row => compareRows(row, boundary) > 0)
        : []
      const rows = merge(first, older)
      cursor = next
      covered = boundary
      liveIds = new Set(scoped ? listed.map(row => row.sessionId) : [])
      patch(shown, { rows, source: 'host', failed: false, loadingMore: false, moreFailed: false })
      cache(hostId, rows)
    } catch (error) {
      if (isNotConnected(error)) wanted = true
      patch(shown, { failed: true })
    } finally {
      patch(shown, { refreshing: false })
    }
  }

  async function fetchPage(hostId: HostId, from: string): Promise<void> {
    const gateway = openGateway(hostId)
    if (!gateway) return
    const shown = generation
    const asked = pages
    patch(shown, { loadingMore: true, moreFailed: false })
    try {
      const answer = await gateway.request('session.list', {
        ...listParams(SESSION_PAGE_SIZE), scope: 'stored', cursor: from
      })
      if (asked !== pages) return
      const page = readSessionList(answer).sort(compareRows)
      const next = nextCursor(answer)
      const before = covered
      const boundary = page.at(-1) ?? before
      const held = getState().rows ?? []
      // A row this page reaches past and does not have was deleted or moved: it goes. At the end of
      // the feed, so does every older row no page had.
      const kept = held.filter(row => liveIds.has(row.sessionId) ||
        (before !== undefined && compareRows(row, before) <= 0) ||
        (next !== null && boundary !== undefined && compareRows(row, boundary) > 0))
      const rows = merge(page, kept)
      // A cursor that does not move would ask for the same page for ever.
      cursor = next === from ? null : next
      covered = boundary
      patch(shown, { rows, loadingMore: false })
      if (held.length < CACHED_ROWS) cache(hostId, rows)
    } catch (error) {
      if (asked !== pages) return
      if (isNotConnected(error)) wanted = true
      patch(shown, { loadingMore: false, moreFailed: true })
      return
    }
    loadIfReached()
  }

  /** The next page, unless one is under way or the last one failed. */
  function loadMore(): Promise<void> {
    const { hostId, loadingMore, moreFailed } = getState()
    if (hostId === undefined || cursor === null || loadingMore || moreFailed) return Promise.resolve()
    return fetchPage(hostId, cursor)
  }

  function loadIfReached(): void {
    const rows = getState().rows ?? []
    const at = rows.findIndex(row => row.sessionId === reached)
    if (at < 0) return
    const boundary = covered
    const end = boundary ? rows.filter(row => compareRows(row, boundary) <= 0).length - 1 : rows.length - 1
    if (at >= end - LOAD_AHEAD_ROWS) void loadMore()
  }

  function refresh(): Promise<void> {
    const { hostId } = getState()
    if (hostId === undefined) return Promise.resolve()
    if (inFlight) return inFlight
    const running: Promise<void> = fetchList(hostId, generation).finally(() => {
      if (inFlight !== running) return
      inFlight = undefined
      // The rows on screen may be older ones the reload did not cover.
      loadIfReached()
    })
    inFlight = running
    return running
  }

  function reset(): void {
    ++pages
    wanted = false
    cursor = null
    covered = undefined
    liveIds = new Set()
    reached = undefined
  }

  return {
    getState,
    subscribe,

    /** Shows a host's sessions: the cached list at once, the host's once connected. */
    show(hostId: HostId, hostProfile?: string): () => void {
      const shown = ++generation
      reset()
      profile = hostProfile
      inFlight = undefined
      wanted = true
      setState({ hostId, ...IDLE })
      const { release } = connections.acquire(hostId)
      void api.sessions.cached(hostId).then(
        cached => {
          // The host's answer, if it came first, is newer.
          if (!cached || getState().source === 'host') return
          const rows = cached.sessions.map(row => ({ ...row, untitled: row.untitled ?? false }))
          patch(shown, { rows, source: 'cache' })
        },
        () => {}
      )
      // Refresh once the connection is open: now, or when it opens. A refresh that failed offline is
      // tried again on the next open; otherwise the list refreshes only on show and on pull.
      const check = () => {
        if (wanted && connections.getState().byHost.get(hostId)?.kind === 'open') void refresh()
      }
      const unsubscribe = connections.subscribe(check)
      check()
      return () => {
        unsubscribe()
        release()
        if (shown === generation) {
          ++generation
          reset()
          setState({ ...IDLE })
        }
      }
    },

    refresh,

    /** A row is on screen: near the end, the next page loads. */
    reach(sessionId: string): void {
      reached = sessionId
      loadIfReached()
    },

    retryMore(): Promise<void> {
      patch(generation, { moreFailed: false })
      return loadMore()
    },

    /**
     * Design 0004 §7: a successful rename or archive answer. The row is replaced with the host's
     * row; an archived row leaves the main list for the Archived one. A list showing another host
     * is left alone.
     */
    applyRow(hostId: HostId, row: SessionRow): void {
      if (getState().hostId !== hostId) return
      const { rows } = getState()
      if (row.archived) {
        liveIds.delete(row.sessionId)
        if (rows) setState({ ...getState(), rows: rows.filter(entry => entry.sessionId !== row.sessionId) })
        return
      }
      const next = [...(rows ?? []).filter(entry => entry.sessionId !== row.sessionId), row]
      next.sort(compareRows)
      setState({ ...getState(), rows: next })
    },

    /** Design 0004 §7: a deleted row, or one the host reported gone. Another host's list is left alone. */
    removeRow(hostId: HostId, sessionId: string): void {
      if (getState().hostId !== hostId) return
      liveIds.delete(sessionId)
      const { rows } = getState()
      if (!rows) return
      const next = rows.filter(row => row.sessionId !== sessionId)
      if (next.length !== rows.length) setState({ ...getState(), rows: next })
    },

    /** Creates a session on the host and returns its stored id. Without close_on_disconnect. */
    async create(): Promise<string> {
      const { hostId } = getState()
      const gateway = hostId === undefined ? undefined : connections.current(hostId)
      if (!gateway) throw new Error('No host is shown.')
      const session = readSessionAnswer(await gateway.request('session.create', {
        source: 'gui', request_id: options.randomId(), ...(profile === undefined ? {} : { profile })
      }))
      if (!session) throw new Error('session.create answered without session ids')
      void refresh()
      return session.storedId
    }
  }
}

export type SessionListStore = ReturnType<typeof createSessionListStore>
