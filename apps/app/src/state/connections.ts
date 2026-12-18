// Design 0002 §7.3 and §7.5: one GatewayConnection per open host, and its state for the banner.
// A host's connection lives while a screen holds it (`acquire` and its `release`), and is replaced
// when the host's settings change or it is removed. `stop()` is final (design 0001 §6.5), so after
// the lifecycle stops the connections, `resume()` builds new ones and tells the stores, which reload
// what they show.
import type { AppApi, HostSummary } from '@xolo/data'
import type { ConnectionState } from '@xolo/hermes-client/gateway'
import type { HostId } from '@xolo/hermes-client/host'
import { connectionBar, type ConnectionBarView } from './connection-bar'
import type { Gateway, GatewayFactory } from './gateway'
import { createPromptDecliner, type DeclinedPrompt, type PendingPrompt, type PromptDecliner } from './prompts'
import { createStore } from './store'

interface ConnectionsState {
  byHost: ReadonlyMap<HostId, ConnectionState>
  /** When a waiting connection's retry timer fires, for the bar's countdown. */
  retryAt: ReadonlyMap<HostId, number>
  /** When a connection entered its current `connecting` attempt, for the bar's 1 s delay. */
  connectingAt: ReadonlyMap<HostId, number>
  /** The platform's last network report; false means no network. Undefined until it reports. */
  online: boolean | undefined
}

const EMPTY: ConnectionsState = {
  byHost: new Map(), retryAt: new Map(), connectingAt: new Map(), online: undefined
}

/** The state after `connection`: the bar's timing follows it. */
function observed(current: ConnectionsState, hostId: HostId, connection: ConnectionState): ConnectionsState {
  const retryAt = new Map(current.retryAt)
  const connectingAt = new Map(current.connectingAt)
  if (connection.kind === 'waiting') retryAt.set(hostId, Date.now() + connection.retryInMs)
  else retryAt.delete(hostId)
  if (connection.kind === 'connecting') {
    // Keep the first moment of the attempt: a repeated report is not a new one.
    if (current.byHost.get(hostId)?.kind !== 'connecting') connectingAt.set(hostId, Date.now())
  } else connectingAt.delete(hostId)
  return { ...current, byHost: new Map(current.byHost).set(hostId, connection), retryAt, connectingAt }
}

interface Live {
  gateway: Gateway
  decliner: PromptDecliner
  offState: () => void
  /** Screens holding the connection; it is closed when the last one lets go. */
  refs: number
  /** The host settings it was built for, once known; a change replaces the connection. */
  settings?: string
  /**
   * The host signed out: the connection is closed and waits for sign-in (design 0002 §7.5). While
   * set, the store's `signInRequired` state is the authority; the gateway itself is idle.
   */
  awaitingSignIn?: boolean
}

export interface Acquired {
  gateway: Gateway
  /** Lets go of the connection; idempotent. */
  release(): void
}

/** What a connection depends on: an open socket would otherwise stay on the old host. */
const settingsOf = (host: HostSummary) =>
  JSON.stringify([host.baseUrl, host.allowCleartext, host.profile ?? null, host.headerNames])

export function createConnectionsStore(api: AppApi, build: GatewayFactory) {
  const { getState, setState, subscribe } = createStore<ConnectionsState>(EMPTY)
  const live = new Map<HostId, Live>()
  const replacedHandlers = new Set<(hostId: HostId, gateway: Gateway) => void>()
  const declinedHandlers = new Set<(hostId: HostId, declined: DeclinedPrompt) => void>()
  let suspended = false
  /** Bumped by every read of the host list: an older read's answer is dropped. */
  let hostsRead = 0

  function emit<A extends unknown[]>(handlers: Set<(...args: A) => void>, ...args: A): void {
    for (const handler of [...handlers]) {
      try { handler(...args) } catch { /* observers own their errors */ }
    }
  }

  function connect(hostId: HostId, refs = 0, settings?: string): Live {
    const gateway = build(api.host(hostId))
    const entry: Live = {
      gateway,
      decliner: createPromptDecliner(gateway, declined => emit(declinedHandlers, hostId, declined)),
      offState: () => {},
      refs,
      settings
    }
    live.set(hostId, entry)
    // onState reports the current state at once, so the entry must be live first.
    entry.offState = gateway.onState(state => {
      // A replaced connection's last states must not overwrite its successor's.
      if (live.get(hostId) === entry) setState(observed(getState(), hostId, state))
    })
    return entry
  }

  function retire(entry: Live): void {
    entry.offState()
    entry.decliner.dispose()
    entry.gateway.stop()
  }

  /** A new connection in place of `entry`, for the same screens. */
  function replace(
    hostId: HostId,
    entry: Live,
    settings = entry.settings,
    awaitingSignIn = entry.awaitingSignIn
  ): void {
    retire(entry)
    const next = connect(hostId, entry.refs, settings)
    next.awaitingSignIn = awaitingSignIn
    if (next.awaitingSignIn) {
      // The new connection reported its idle state; the bar shows sign-in required, not a network
      // error, until `signedIn` starts it (design 0002 §7.5).
      setState(observed(getState(), hostId, { kind: 'signInRequired' }))
    } else if (!suspended) {
      next.gateway.start()
    }
    emit(replacedHandlers, hostId, next.gateway)
  }

  /**
   * The host signed out or its sign-in expired: close its socket at once and hold a replacement in
   * sign-in required until the host signs in again. `stop()` is final (design 0001 §6.5), and a
   * screen still holds the connection it acquired, so a replacement is how it can connect later.
   */
  function holdForSignIn(hostId: HostId, entry: Live): void {
    replace(hostId, entry, entry.settings, true)
  }

  function drop(hostId: HostId, entry: Live): void {
    retire(entry)
    live.delete(hostId)
    const byHost = new Map(getState().byHost)
    const retryAt = new Map(getState().retryAt)
    const connectingAt = new Map(getState().connectingAt)
    byHost.delete(hostId)
    retryAt.delete(hostId)
    connectingAt.delete(hostId)
    setState({ ...getState(), byHost, retryAt, connectingAt })
  }

  /** Follows the saved hosts: a removed host's connection closes, a changed one is rebuilt. */
  async function syncHosts(): Promise<void> {
    const read = ++hostsRead
    let hosts: HostSummary[]
    try {
      hosts = await api.hosts.list()
    } catch {
      return
    }
    if (read !== hostsRead) return
    for (const [hostId, entry] of [...live]) {
      const host = hosts.find(saved => saved.id === hostId)
      if (!host) {
        drop(hostId, entry)
        continue
      }
      const settings = settingsOf(host)
      if (entry.settings === undefined) entry.settings = settings
      else if (entry.settings !== settings) replace(hostId, entry, settings)
    }
  }

  return {
    getState,
    subscribe,

    /**
     * Follows sign-in: a sign-out closes the host's connection and holds it until the host signs in
     * again, then starts it.
     */
    start(): () => void {
      const stopAuth = api.onAuthState((hostId, auth) => {
        const entry = live.get(hostId)
        if (!entry) return
        if (auth.kind === 'signedIn') {
          const waited = entry.awaitingSignIn === true
          entry.awaitingSignIn = false
          if (!suspended && (waited || entry.gateway.state.kind === 'signInRequired')) {
            entry.gateway.start()
          }
          return
        }
        if (!entry.awaitingSignIn) holdForSignIn(hostId, entry)
      })
      const stopHosts = api.hosts.onChange(() => { void syncHosts() })
      return () => {
        stopAuth()
        stopHosts()
        ++hostsRead
        for (const entry of live.values()) retire(entry)
        live.clear()
        setState({ byHost: new Map(), retryAt: new Map(), connectingAt: new Map(), online: getState().online })
      }
    },

    /** The host's connection, built and started on first use, held until `release()`. */
    acquire(hostId: HostId): Acquired {
      let entry = live.get(hostId)
      if (!entry) {
        entry = connect(hostId)
        if (!suspended) entry.gateway.start()
        // Learn the settings it was built for, so a later edit is noticed.
        void syncHosts()
      }
      entry.refs += 1
      let released = false
      return {
        gateway: entry.gateway,
        release() {
          if (released) return
          released = true
          const held = live.get(hostId)
          if (!held) return
          held.refs -= 1
          if (held.refs <= 0) drop(hostId, held)
        }
      }
    },

    current: (hostId: HostId): Gateway | undefined => live.get(hostId)?.gateway,

    /**
     * The platform's network report (design 0005 §9): the session's bar says "Offline." while it
     * is false, whether or not the socket has noticed yet.
     */
    network(connected: boolean): void {
      if (getState().online === connected) return
      setState({ ...getState(), online: connected })
    },

    /**
     * The bar's row for a host, or undefined while it hides: design 0005 §9's one selector, used
     * both to draw the bar and as the reason for actions that need the host (R19).
     */
    bar(hostId: HostId, hostName: string, loaded: boolean, now: number): ConnectionBarView | undefined {
      const state = getState()
      return connectionBar({
        hostName,
        connection: state.byHost.get(hostId),
        retryAt: state.retryAt.get(hostId),
        connectingAt: state.connectingAt.get(hostId),
        online: state.online,
        loaded,
        now
      })
    },

    /** Declines a prompt found in a snapshot, sharing the event path's once-only notice. */
    decline(hostId: HostId, sessionId: string, prompt: PendingPrompt): void {
      live.get(hostId)?.decliner.decline(sessionId, prompt)
    },

    /** The app went to the background long enough: close every connection. */
    suspend(): void {
      suspended = true
      // A connection held for sign-in is already closed and must not report a lost network.
      for (const entry of live.values()) if (!entry.awaitingSignIn) entry.gateway.stop()
    },

    /** Back from `suspend()`: a new connection for every host that had one, unless it waits for sign-in. */
    resume(): void {
      suspended = false
      for (const [hostId, entry] of [...live]) {
        if (entry.awaitingSignIn) continue
        if (entry.gateway.state.kind === 'stopped') replace(hostId, entry)
        else if (entry.gateway.state.kind === 'idle') entry.gateway.start()
      }
    },

    /** The app returned to the foreground or the network came back (design 0001 §6.5). */
    wake(): void {
      if (suspended) return
      for (const entry of live.values()) entry.gateway.wake()
    },

    /** A host's connection was rebuilt; the stores move their handlers to it and reload. */
    onReplaced(handler: (hostId: HostId, gateway: Gateway) => void): () => void {
      replacedHandlers.add(handler)
      return () => { replacedHandlers.delete(handler) }
    },

    onDeclined(handler: (hostId: HostId, declined: DeclinedPrompt) => void): () => void {
      declinedHandlers.add(handler)
      return () => { declinedHandlers.delete(handler) }
    }
  }
}

export type ConnectionsStore = ReturnType<typeof createConnectionsStore>
