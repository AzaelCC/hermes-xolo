// Design 0002 §5.2 and §7.6 (Sessions): a host's sessions, from the cache first, then from
// `session.list` once the connection is open. The resulting list is cached for the next start.
import type { AppApi, SessionListDocument } from '@xolo/data'
import type { HostId } from '@xolo/hermes-client/host'
import type { ConnectionsStore } from './connections'
import { isNotConnected } from './gateway'
import { createStore } from './store'
import { readSessionAnswer } from '../transcript/answer'

export type SessionRow = SessionListDocument['sessions'][number]

export interface SessionListState {
  hostId?: HostId
  /** Undefined until the cache or the host answered. */
  rows?: SessionRow[]
  source?: 'cache' | 'host'
  refreshing: boolean
  /** The last refresh failed; the rows shown, if any, are older. */
  failed: boolean
}

export const SESSION_LIST_LIMIT = 50

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** Hermes Agent reports times in epoch seconds; the cache stores milliseconds. */
function epochMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
}

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined

/** `session.list`'s rows; a row without an id is skipped. */
export function readSessionList(value: unknown): SessionRow[] {
  const sessions = isRecord(value) && Array.isArray(value.sessions) ? value.sessions : []
  const rows: SessionRow[] = []
  for (const row of sessions) {
    if (!isRecord(row) || typeof row.id !== 'string' || !row.id) continue
    rows.push({
      sessionId: row.id,
      title: optionalText(row.title),
      preview: optionalText(row.preview),
      updatedAt: epochMs(row.last_active_at) ?? epochMs(row.started_at) ?? 0
    })
  }
  return rows
}

export function createSessionListStore(
  api: AppApi,
  connections: ConnectionsStore,
  options: { randomId: () => string; now?: () => number }
) {
  const { getState, setState, subscribe } = createStore<SessionListState>({ refreshing: false, failed: false })
  const now = options.now ?? Date.now
  /** Bumped by every show(): answers for an earlier one are dropped. */
  let generation = 0
  /** A refresh was asked for while the connection was not open. */
  let wanted = false
  let inFlight: Promise<void> | undefined

  function patch(shown: number, next: Partial<SessionListState>): void {
    if (shown === generation) setState({ ...getState(), ...next })
  }

  async function fetchList(hostId: HostId, shown: number): Promise<void> {
    const gateway = connections.current(hostId)
    if (!gateway || gateway.state.kind !== 'open') {
      wanted = true
      return
    }
    wanted = false
    patch(shown, { refreshing: true })
    try {
      const answer = await gateway.request('session.list', { limit: SESSION_LIST_LIMIT })
      let rows = readSessionList(answer)
      // The canonical gateway's default list omits saved sessions with no live runtime.
      // The legacy gateway returns its full list without a scope.
      if (isRecord(answer) && answer.scope === 'live') {
        const stored = await gateway.request('session.list', { limit: SESSION_LIST_LIMIT, scope: 'stored' })
        const byId = new Map(rows.map(row => [row.sessionId, row]))
        for (const row of readSessionList(stored)) {
          if (!byId.has(row.sessionId)) byId.set(row.sessionId, row)
        }
        rows = [...byId.values()]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, SESSION_LIST_LIMIT)
      }
      patch(shown, { rows, source: 'host', failed: false })
      const document: SessionListDocument = { schema: 1, fetchedAt: now(), sessions: rows }
      // The cache is a convenience: a failed write only costs the next start its instant list.
      void api.sessions.store(hostId, document).catch(() => {})
    } catch (error) {
      if (isNotConnected(error)) wanted = true
      patch(shown, { failed: true })
    } finally {
      patch(shown, { refreshing: false })
    }
  }

  function refresh(): Promise<void> {
    const { hostId } = getState()
    if (hostId === undefined) return Promise.resolve()
    if (inFlight) return inFlight
    const running: Promise<void> = fetchList(hostId, generation).finally(() => {
      if (inFlight === running) inFlight = undefined
    })
    inFlight = running
    return running
  }

  return {
    getState,
    subscribe,

    /** Shows a host's sessions: the cached list at once, the host's once connected. */
    show(hostId: HostId): () => void {
      const shown = ++generation
      inFlight = undefined
      wanted = true
      setState({ hostId, refreshing: false, failed: false })
      const { release } = connections.acquire(hostId)
      void api.sessions.cached(hostId).then(
        cached => {
          // The host's answer, if it came first, is newer.
          if (cached && getState().source !== 'host') patch(shown, { rows: cached.sessions, source: 'cache' })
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
          wanted = false
          setState({ refreshing: false, failed: false })
        }
      }
    },

    refresh,

    /** Creates a session on the host and returns its stored id. Without close_on_disconnect. */
    async create(): Promise<string> {
      const { hostId } = getState()
      const gateway = hostId === undefined ? undefined : connections.current(hostId)
      if (!gateway) throw new Error('No host is shown.')
      const session = readSessionAnswer(await gateway.request('session.create', {
        source: 'gui', request_id: options.randomId()
      }))
      if (!session) throw new Error('session.create answered without session ids')
      void refresh()
      return session.storedId
    }
  }
}

export type SessionListStore = ReturnType<typeof createSessionListStore>
