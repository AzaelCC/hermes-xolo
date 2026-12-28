// Design 0004 §5: what the host says each live session is doing, from `session.active_list`. It is
// asked every 3 s, and only while a list is on screen, the connection is open and the app is in the
// foreground.
import type { HostId } from '@xolo/hermes-client/host'
import type { ConnectionsStore } from './connections'
import { createStore } from './store'
import { isRecord } from '../transcript/guards'

export const LIVE_POLL_MS = 3_000

export type LiveState = 'running' | 'needsYou'

export interface LiveStatesState {
  hostId?: HostId
  /** By stored session id. A session that is not here shows no state: Xolo infers none (R11). */
  byId: ReadonlyMap<string, LiveState>
}

const NONE: LiveStatesState = { byId: new Map() }

/** Design 0004 §5's table. `idle` and a status this build does not know show nothing. */
const STATES = new Map<unknown, LiveState>([
  ['working', 'running'],
  ['streaming', 'running'],
  ['starting', 'running'],
  ['resuming', 'running'],
  ['waiting', 'needsYou']
])

function readLiveStates(answer: unknown): Map<string, LiveState> {
  if (!isRecord(answer) || !Array.isArray(answer.sessions)) {
    throw new Error('session.active_list answered without sessions')
  }
  const byId = new Map<string, LiveState>()
  for (const item of answer.sessions) {
    if (!isRecord(item)) continue
    // The stored id, which the rows have; `id` is the runtime's on some hosts.
    const id = item.session_key
    const state = STATES.get(item.status)
    if (typeof id === 'string' && state) byId.set(id, state)
  }
  return byId
}

const same = (a: ReadonlyMap<string, LiveState>, b: ReadonlyMap<string, LiveState>) =>
  a.size === b.size && [...a].every(([id, state]) => b.get(id) === state)

interface Watcher {
  hostId: HostId
  profile?: string
}

/** One run of the poll, from its start to its stop. */
interface Poll {
  key: string
  watcher: Watcher
  timer?: ReturnType<typeof setTimeout>
  asking: boolean
  /** `refresh()` came while a request was out, whose answer may predate the change. */
  again: boolean
  failures: number
}

export function createLiveStates(connections: ConnectionsStore) {
  const { getState, setState, subscribe } = createStore<LiveStatesState>(NONE)
  /** The lists on screen. The last one added names the host to ask. */
  const watchers = new Set<Watcher>()
  let foreground = true
  let poll: Poll | undefined

  async function ask(run: Poll): Promise<void> {
    clearTimeout(run.timer)
    const { hostId, profile } = run.watcher
    const gateway = connections.current(hostId)
    run.asking = true
    try {
      if (!gateway) throw new Error('No connection to ask.')
      const answer = await gateway.request('session.active_list', profile === undefined ? {} : { profile })
      const byId = readLiveStates(answer)
      if (poll !== run) return
      run.failures = 0
      if (getState().hostId !== hostId || !same(getState().byId, byId)) setState({ hostId, byId })
    } catch {
      if (poll !== run) return
      // The last answer stands for one more poll; after that it may be gone on the host.
      if (++run.failures === 2) setState(NONE)
    } finally {
      run.asking = false
    }
    if (run.again) {
      run.again = false
      void ask(run)
    } else {
      run.timer = setTimeout(() => { void ask(run) }, LIVE_POLL_MS)
    }
  }

  /** Starts, stops or moves the poll to match what is on screen now. */
  function check(): void {
    const watcher = [...watchers].at(-1)
    const wanted = foreground && watcher && connections.getState().byHost.get(watcher.hostId)?.kind === 'open'
      ? watcher
      : undefined
    const key = wanted && JSON.stringify([wanted.hostId, wanted.profile ?? null])
    // A closed connection keeps nothing true (design 0004 §5), even when the list is away or
    // comes back while it is still closed. Leaving the list or the foreground keeps the last
    // answer, so the rows stay as they are while it is away and on the way back until a fresh
    // answer replaces it whole.
    const shownFor = getState().hostId
    if (shownFor !== undefined && connections.getState().byHost.get(shownFor)?.kind !== 'open') setState(NONE)
    if (key === poll?.key) return
    if (poll) {
      clearTimeout(poll.timer)
      poll = undefined
    }
    if (!wanted || key === undefined) return
    poll = { key, watcher: wanted, asking: false, again: false, failures: 0 }
    void ask(poll)
  }

  return {
    getState,
    subscribe,

    /** Follows the connections; returns a stop function. */
    start(): () => void {
      const unsubscribe = connections.subscribe(check)
      check()
      return () => {
        unsubscribe()
        watchers.clear()
        check()
      }
    },

    /** A list of this host is on screen until the returned function is called. */
    watch(hostId: HostId, profile?: string): () => void {
      const watcher = { hostId, profile }
      watchers.add(watcher)
      check()
      return () => {
        watchers.delete(watcher)
        check()
      }
    },

    /** The app came to the foreground or left it (on desktop, the window was shown or hidden). */
    foreground(shown: boolean): void {
      foreground = shown
      check()
    },

    /** Asks at once, for a change the host has just reported. Does nothing while stopped. */
    refresh(): void {
      if (!poll) return
      if (poll.asking) poll.again = true
      else void ask(poll)
    }
  }
}

export type LiveStates = ReturnType<typeof createLiveStates>
