// Design 0002 §5.2 and design 0004 §4: a host's sessions and its archived ones. Each list shows the
// cache first, then the host's once the connection is open, a page at a time to the oldest one: the
// main list from `session.list`, the archived one from the host's REST route (§4.5). Their first
// rows are cached for the next start.
import type { AppApi, CachedRow, SessionRow } from '@xolo/data'
import { HermesError, type HostId } from '@xolo/hermes-client/host'
import type { ConnectionsStore } from './connections'
import { isNotConnected, type Gateway } from './gateway'
import {
  createPagedRows, IDLE_ROWS, mergeRows, type PagedRows, type PagedRowsState, type PageSource
} from './paged-rows'
import { compareRows, readSessionList, sessionRowFrom } from './session-row'
import { createStore } from './store'
import { readSessionAnswer } from '../transcript/answer'
import { isRecord } from '../transcript/guards'

export { LOAD_AHEAD_ROWS } from './paged-rows'

/** The two sides of the *Sessions | Archived* switch. */
export type SessionView = 'sessions' | 'archived'

/** The main list's fields are at the top; the archived list has its own set. */
export interface SessionListState extends PagedRowsState {
  hostId?: HostId
  archived: PagedRowsState
}

export const SESSION_PAGE_SIZE = 50
/** The host's largest page. The stored feed leaves out sessions open on the host; this has them. */
export const SESSION_LIVE_LIMIT = 200
/** Design 0004 §4.7. */
export const CACHED_ROWS = 100

const IDLE: SessionListState = { ...IDLE_ROWS, archived: IDLE_ROWS }

const nextCursor = (answer: unknown): string | null =>
  isRecord(answer) && typeof answer.next_cursor === 'string' && answer.next_cursor ? answer.next_cursor : null

const withTitleFlag = (row: CachedRow): SessionRow => ({ ...row, untitled: row.untitled ?? false })

/** The host shown, and its two lists. A new one for every show(), so late answers find it gone. */
interface Shown {
  hostId: HostId
  profile?: string
  sessions: PagedRows
  archived: PagedRows
}

export function createSessionListStore(
  api: AppApi,
  connections: ConnectionsStore,
  options: { randomId: () => string; now?: () => number }
) {
  const { getState, setState, subscribe } = createStore<SessionListState>(IDLE)
  const now = options.now ?? Date.now
  let shown: Shown | undefined

  function openGateway(hostId: HostId): Gateway {
    const gateway = connections.current(hostId)
    if (gateway?.state.kind !== 'open') throw new HermesError({ kind: 'notConnected' })
    return gateway
  }

  const listParams = (limit: number, profile: string | undefined) =>
    ({ limit, picker: true, ...(profile === undefined ? {} : { profile }) })

  function sessionsSource(hostId: HostId, profile: string | undefined): PageSource<string> {
    const stored = (cursor?: string) => openGateway(hostId).request('session.list', {
      ...listParams(SESSION_PAGE_SIZE, profile), scope: 'stored', ...(cursor === undefined ? {} : { cursor })
    })
    return {
      async first() {
        const answer = await openGateway(hostId).request('session.list', listParams(SESSION_LIVE_LIMIT, profile))
        const listed = readSessionList(answer)
        // The canonical gateway's default list omits saved sessions with no live runtime, and its
        // stored feed is the one that pages. The legacy gateway returns its full list without a scope.
        if (!isRecord(answer) || answer.scope !== 'live') return { rows: mergeRows(listed), next: null }
        const page = await stored()
        const rows = readSessionList(page).sort(compareRows)
        return {
          rows: mergeRows(listed, rows),
          next: nextCursor(page),
          boundary: rows.at(-1),
          pinned: listed.map(row => row.sessionId)
        }
      },
      async after(cursor) {
        const answer = await stored(cursor)
        return { rows: readSessionList(answer), next: nextCursor(answer) }
      },
      offline: isNotConnected
    }
  }

  function archivedSource(hostId: HostId, profile: string | undefined): PageSource<number> {
    async function after(offset: number) {
      const query = `archived=only&order=recent&limit=${SESSION_PAGE_SIZE}&offset=${offset}` +
        (profile === undefined ? '' : `&profile=${encodeURIComponent(profile)}`)
      const answer = await api.host(hostId).request('GET', `/api/sessions?${query}`)
      if (!isRecord(answer) || !Array.isArray(answer.sessions)) {
        throw new Error('The archived route answered without sessions.')
      }
      const rows = answer.sessions.flatMap(raw => {
        const row = sessionRowFrom(raw)
        return row ? [{ ...row, archived: true }] : []
      })
      // The offset counts what the host returned, rows Xolo could not read included.
      const count = answer.sessions.length
      return { rows, next: count < SESSION_PAGE_SIZE ? null : offset + count }
    }
    return {
      async first() {
        const page = await after(0)
        return { ...page, boundary: [...page.rows].sort(compareRows).at(-1) }
      },
      after,
      offline: error => error instanceof HermesError &&
        (error.detail.kind === 'notConnected' || error.detail.kind === 'unreachable'),
      missing: error => error instanceof HermesError &&
        error.detail.kind === 'unexpected' && error.detail.status === 404,
      back: offset => Math.max(0, offset - 1)
    }
  }

  function open(hostId: HostId, profile: string | undefined, cached: Promise<Cached>): Shown {
    /** What the host has answered since this show(), by list. */
    const answered: Partial<Record<SessionView, SessionRow[]>> = {}

    function save(view: SessionView, rows: SessionRow[]): void {
      answered[view] = rows.slice(0, CACHED_ROWS)
      // The document holds both lists: the one not answered yet keeps what was cached for it.
      void cached.then(document => {
        const sessions = answered.sessions ?? document?.sessions
        // Without a main list, an empty one would be cached as the host's.
        if (!sessions) return
        return api.sessions.store(hostId, {
          // The main list's age: the archived one answering alone does not make it newer.
          schema: 2, fetchedAt: answered.sessions || !document ? now() : document.fetchedAt,
          sessions, archived: answered.archived ?? document?.archived ?? []
        })
        // The cache is a convenience: a failed write only costs the next start its instant list.
      }).catch(() => {})
    }

    const target = (view: SessionView) => ({
      ready: () => connections.current(hostId)?.state.kind === 'open',
      shown: () => shown === host,
      read: (): PagedRowsState => view === 'sessions' ? getState() : getState().archived,
      write(next: Partial<PagedRowsState>) {
        if (shown !== host) return
        const state = getState()
        setState(view === 'sessions' ? { ...state, ...next } : { ...state, archived: { ...state.archived, ...next } })
      },
      save: (rows: SessionRow[]) => save(view, rows)
    })

    const host: Shown = {
      hostId,
      profile,
      sessions: createPagedRows(sessionsSource(hostId, profile), target('sessions'), CACHED_ROWS),
      archived: createPagedRows(archivedSource(hostId, profile), target('archived'), CACHED_ROWS)
    }
    return host
  }

  type Cached = Awaited<ReturnType<AppApi['sessions']['cached']>>

  /** Reloads one list, or both. */
  function refresh(view?: SessionView): Promise<void> {
    if (!shown) return Promise.resolve()
    if (view) return shown[view].refresh()
    return Promise.all([shown.sessions.refresh(), shown.archived.refresh()]).then(() => {})
  }

  return {
    getState,
    subscribe,

    /** Shows a host's sessions: the cached lists at once, the host's once connected. */
    show(hostId: HostId, profile?: string): () => void {
      const cached = api.sessions.cached(hostId).catch((): Cached => undefined)
      const host = open(hostId, profile, cached)
      shown = host
      setState({ ...IDLE, hostId })
      const { release } = connections.acquire(hostId)
      void cached.then(document => {
        if (!document || shown !== host) return
        const state = getState()
        // The host's answer, if it came first, is newer.
        setState({
          ...state,
          ...(state.source === 'host' ? {} : { rows: document.sessions.map(withTitleFlag), source: 'cache' }),
          archived: state.archived.source === 'host'
            ? state.archived
            : { ...state.archived, rows: document.archived.map(withTitleFlag), source: 'cache' }
        })
      })
      // Read once the connection is open: now, or when it opens. A read that failed offline is
      // tried again on the next open; otherwise a list reloads only on show and on pull.
      const check = () => {
        if (shown !== host) return
        host.sessions.resume()
        host.archived.resume()
      }
      const unsubscribe = connections.subscribe(check)
      check()
      return () => {
        unsubscribe()
        release()
        if (shown === host) {
          shown = undefined
          setState(IDLE)
        }
      }
    },

    refresh,

    /** A row is on screen: near the end, the next page of its list loads. */
    reach(sessionId: string, view: SessionView = 'sessions'): void {
      shown?.[view].reach(sessionId)
    },

    retryMore(view: SessionView = 'sessions'): Promise<void> {
      return shown?.[view].retryMore() ?? Promise.resolve()
    },

    /**
     * Design 0004 §7: a successful rename or archive answer. The row is replaced with the host's
     * row, in the list its `archived` flag names, and leaves the other. A list showing another host
     * is left alone.
     */
    applyRow(hostId: HostId, row: SessionRow): void {
      if (shown?.hostId !== hostId) return
      shown[row.archived ? 'sessions' : 'archived'].drop(row.sessionId)
      shown[row.archived ? 'archived' : 'sessions'].put(row)
    },

    /** Design 0004 §7: a deleted row, or one the host reported gone. Another host's list is left alone. */
    removeRow(hostId: HostId, sessionId: string): void {
      if (shown?.hostId !== hostId) return
      shown.sessions.drop(sessionId)
      shown.archived.drop(sessionId)
    },

    /** Creates a session on the host and returns its stored id. Without close_on_disconnect. */
    async create(): Promise<string> {
      const host = shown
      const gateway = host && connections.current(host.hostId)
      if (!host || !gateway) throw new Error('No host is shown.')
      const session = readSessionAnswer(await gateway.request('session.create', {
        source: 'gui', request_id: options.randomId(),
        ...(host.profile === undefined ? {} : { profile: host.profile })
      }))
      if (!session) throw new Error('session.create answered without session ids')
      void refresh('sessions')
      return session.storedId
    }
  }
}

export type SessionListStore = ReturnType<typeof createSessionListStore>
