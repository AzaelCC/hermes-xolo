// Design 0001 §6: one host's gateway connection, in the UI runtime. It owns one vendored
// JsonRpcGatewayClient for the host's lifetime, so the client's replay cursors survive reconnects,
// and decides when to dial, which the vendored client never does.
import { JsonRpcGatewayError, type ServerRequestHandler } from '@xolo/hermes-vendored/json-rpc-channel'
import {
  APPROVAL_RESPOND_TIMEOUT_MS,
  type GatewayEvent,
  JsonRpcGatewayClient
} from '@xolo/hermes-vendored/json-rpc-gateway'
import type { SocketOpener } from './adapters'
import { type DialEnd, closeEnd, hostFailure, isRefusedHandshake } from './dial-end'
import { HermesError } from './errors'
import type { HostApi } from './host-api'

export type ConnectionState =
  | { kind: 'idle' }
  | { kind: 'connecting'; attempt: number }
  | { kind: 'open' }
  | { kind: 'waiting'; retryInMs: number; last: DialEnd }
  | { kind: 'signInRequired' }
  | { kind: 'stopped' }

export interface GatewayConnectionOptions {
  /** A number in [0, 1) for the retry delay's jitter; tests inject their own. Default `Math.random`. */
  random?: () => number
}

/** First retry delay's upper bound (§6.3); each failed dial in a row doubles it, up to the cap. */
export const RETRY_BASE_MS = 300
export const RETRY_CAP_MS = 15_000
/** A socket open this long counts as a success: the next drop starts the delays over. */
export const STABLE_OPEN_MS = 5_000
/** From the dial to the socket's open. */
export const CONNECT_TIMEOUT_MS = 15_000
/** The vendored client's own default, for calls that name no deadline. */
export const REQUEST_TIMEOUT_MS = 120_000
/** A wake probe replaces a zombie socket before the heartbeat would notice it. */
export const WAKE_PROBE_TIMEOUT_MS = 2_000

export const GATEWAY_SUBPROTOCOL = 'hermes-gateway-v1'
export const TICKET_SUBPROTOCOL_PREFIX = 'hermes-gateway-ticket.'

const NOT_CONNECTED = 'gateway not connected'

/** One attempt to open the socket, from the first `HostApi` call to the socket's end. */
interface Dial {
  ended: boolean
  /** The SocketOpener threw. */
  openFailed?: boolean
  /** Set once a socket exists: when it was created, and what the platform said about it. */
  socketAt?: number
  openedAt?: number
  errorText?: string
  closeCode?: number
  closeReason?: string
  /** Concurrent wake/reconnect notifications share this barrier wait. */
  resync?: Promise<void>
  wake?: AbortController
}

export class GatewayConnection {
  readonly #host: HostApi
  readonly #openSocket: SocketOpener
  readonly #random: () => number
  readonly #client: JsonRpcGatewayClient
  readonly #stateHandlers = new Set<(state: ConnectionState) => void>()
  readonly #resyncHandlers = new Set<(sessionIds: string[]) => void>()
  #shownSessions = new Set<string>()
  #workingSessions = new Set<string>()
  #hasOpened = false
  #state: ConnectionState = { kind: 'idle' }
  #dial: Dial | undefined
  /** What the socket factory needs for the dial in progress. */
  #socket: { dial: Dial; protocols: string[]; headers: Record<string, string> } | undefined
  #timer: ReturnType<typeof setTimeout> | undefined
  /** Dials that ended in a row without their socket staying open for STABLE_OPEN_MS. */
  #failures = 0
  /** Set by a refusal: the next dial asks for the auth state before it mints. */
  #checkAuth = false

  constructor(host: HostApi, openSocket: SocketOpener, options: GatewayConnectionOptions = {}) {
    this.#host = host
    this.#openSocket = openSocket
    this.#random = options.random ?? Math.random
    this.#client = new JsonRpcGatewayClient({
      connectTimeoutMs: CONNECT_TIMEOUT_MS,
      notConnectedErrorMessage: NOT_CONNECTED,
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
      // The stall probe's in-flight-work signal (design 0005 §4.5): one extra probe while a turn runs.
      workingSessionCount: () => this.#workingSessions.size,
      socketFactory: url => this.#createSocket(url),
      onSocketClose: event => {
        this.#socketClosed(event.code)
        return false
      }
    })
    // A transition to closed that no socket close explains is the vendored client finding the socket
    // dead: its heartbeat deadline passed, or its stall probe went unanswered. Both leave through the
    // same exit: it drops the socket itself, then closes it after its close listener stopped listening.
    this.#client.onState(state => {
      const dial = this.#dial
      if (state === 'closed' && dial?.openedAt !== undefined && !dial.ended) {
        this.#endDial(dial, { kind: 'heartbeatLost' })
      }
    })
  }

  get state(): ConnectionState {
    return this.#state
  }

  /** Calls `handler` with the current state at once, then on every change. */
  onState(handler: (state: ConnectionState) => void): () => void {
    this.#stateHandlers.add(handler)
    this.#notify(handler)
    return () => { this.#stateHandlers.delete(handler) }
  }

  onEvent(handler: (event: GatewayEvent) => void): () => void {
    return this.#client.onEvent(handler)
  }

  /** Replace the sessions on screen, including updated runtime ids after session.resume. */
  setShownSessions(sessionIds: readonly string[]): void {
    this.#shownSessions = new Set(sessionIds)
  }

  /** Replace the runtime ids whose turns are running, for the stall probe (design 0005 §4.5). */
  setWorkingSessions(sessionIds: readonly string[]): void {
    this.#workingSessions = new Set(sessionIds)
  }

  /** After reconnect or wake, asks the UI to resume these sessions and adopt their transcript. */
  onResync(handler: (sessionIds: string[]) => void): () => void {
    this.#resyncHandlers.add(handler)
    return () => { this.#resyncHandlers.delete(handler) }
  }

  onRequest(handler: ServerRequestHandler): () => void {
    return this.#client.onRequest(handler)
  }

  /**
   * Resolves once the reconnect replay for `sessionId` has been dispatched: true when history reads
   * may proceed, false when the socket was lost first. True at once when no replay is pending.
   */
  replayBarrier(sessionId: string): Promise<boolean> {
    return this.#client.sessionReplayBarrier(sessionId) ?? Promise.resolve(true)
  }

  /**
   * Begin connecting. Does nothing while already running or after `stop()`; after
   * `signInRequired` it starts over, for the app to call once the user signed in again.
   */
  start(): void {
    if (this.#state.kind !== 'idle' && this.#state.kind !== 'signInRequired') return
    this.#failures = 0
    this.#checkAuth = false
    void this.#connect()
  }

  /** Close and stay closed. */
  stop(): void {
    if (this.#state.kind === 'stopped') return
    this.#halt()
    this.#setState({ kind: 'stopped' })
  }

  /** Probe an open socket, or skip a pending retry delay. Concurrent wakes share one probe. */
  wake(): void {
    if (this.#state.kind === 'waiting') {
      clearTimeout(this.#timer)
      this.#timer = undefined
      void this.#connect()
      return
    }
    const dial = this.#dial
    if (this.#state.kind !== 'open' || !dial || dial.ended || dial.wake) return
    const controller = new AbortController()
    dial.wake = controller
    void this.#probe(dial, controller)
  }

  /**
   * Sends one call. Fails at once with `notConnected` while the socket is down: calls are never
   * queued across reconnects, where a queued approval could land minutes late. A JSON-RPC error
   * answer is `rpc`; no answer within the deadline is `timeout`. An abort through `signal` rejects
   * with an AbortError (the signal's reason when that is an Error), whether connected or not.
   */
  async request<T>(
    method: string,
    params: Record<string, unknown> = {},
    options: { timeoutMs?: number; signal?: AbortSignal } = {}
  ): Promise<T> {
    // The vendored client reports a missing socket before it looks at the signal.
    if (options.signal?.aborted) throw abortError(options.signal)
    // Hermes Agent's own approval window, so an answer is never given up on before the host does.
    const timeoutMs = options.timeoutMs ??
      (method === 'approval.respond' ? APPROVAL_RESPOND_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
    // The deadline is ours rather than the vendored client's, so `timeout` is known, not guessed
    // from an error message.
    const deadline = new AbortController()
    let timedOut = false
    const timer = timeoutMs > 0
      ? setTimeout(() => { timedOut = true; deadline.abort() }, timeoutMs)
      : undefined
    const forward = () => deadline.abort()
    options.signal?.addEventListener('abort', forward, { once: true })
    if (options.signal?.aborted) deadline.abort()
    try {
      return await this.#client.request<T>(method, params, 0, deadline.signal)
    } catch (error) {
      if (timedOut) throw new HermesError({ kind: 'timeout' })
      if (options.signal?.aborted) throw abortError(options.signal)
      if (error instanceof JsonRpcGatewayError) {
        // An error frame without a numeric code is treated as the internal error it reports.
        throw new HermesError({ kind: 'rpc', code: error.code ?? -32603, message: error.message })
      }
      // Not connected, or the socket dropped while the call waited for its answer.
      throw new HermesError({ kind: 'notConnected' })
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', forward)
    }
  }

  async #probe(dial: Dial, controller: AbortController): Promise<void> {
    // A wake during reconnect's barrier wait is covered by that notification, even if replay
    // finishes before the probe. A later wake on the same socket still needs its own resync.
    const resyncPending = dial.resync !== undefined
    try {
      await this.request('gateway.ping', {}, { timeoutMs: WAKE_PROBE_TIMEOUT_MS, signal: controller.signal })
    } catch (error) {
      if (this.#dial !== dial || dial.ended || controller.signal.aborted) return
      // Any JSON-RPC answer proves the socket is responsive, even a rejected ping.
      if (!(error instanceof HermesError) || error.detail.kind !== 'rpc') {
        // Mark the old dial ended before closing: neither its close nor its pending callbacks own
        // the replacement. Do not enter the retry backoff for a socket found dead on wake.
        this.#halt()
        void this.#connect()
        return
      }
    } finally {
      if (dial.wake === controller) dial.wake = undefined
    }
    if (this.#dial === dial && !dial.ended && !resyncPending) this.#resync(dial)
  }

  async #connect(): Promise<void> {
    const dial: Dial = { ended: false }
    this.#dial = dial
    this.#setState({ kind: 'connecting', attempt: this.#failures + 1 })
    const current = () => this.#dial === dial && !dial.ended

    let url: string
    try {
      if (this.#checkAuth) {
        const auth = await this.#host.authState()
        if (!current()) return
        // Asked and answered; a check that failed is asked again by the next dial.
        this.#checkAuth = false
        if (auth.kind !== 'signedIn') {
          this.#signInRequired()
          return
        }
      }
      const ticket = await this.#host.mintTicket()
      if (!current()) return
      const prep = await this.#host.socketPrep()
      if (!current()) return
      url = prep.url
      this.#socket = {
        dial,
        // The ticket rides in the subprotocol, never in the URL. With `urlToken`, socketPrep's URL
        // carries the credential (§5.2 step 3). The host selects no subprotocol on that path.
        protocols: ticket.kind === 'ticket'
          ? [GATEWAY_SUBPROTOCOL, TICKET_SUBPROTOCOL_PREFIX + ticket.ticket]
          : [],
        headers: prep.headers
      }
    } catch (error) {
      if (!current()) return
      const failure = hostFailure(error)
      if (failure.kind === 'signInRequired') this.#signInRequired()
      else this.#endDial(dial, failure)
      return
    }

    try {
      await this.#client.connect(url)
    } catch {
      if (!current()) return
      this.#endDial(dial, this.#handshakeEnd(dial))
      // An error before open leaves the vendored client holding the socket; drop it, so the next
      // connect() starts clean. The dial has ended, so the resulting state change is ignored.
      this.#client.close()
      return
    } finally {
      if (this.#socket?.dial === dial) this.#socket = undefined
    }
    if (!current()) return
    dial.openedAt = Date.now()
    const reconnect = this.#hasOpened
    this.#hasOpened = true
    // Replay barriers are already installed by the vendored client's open listener. Snapshot
    // before notifying state observers, which can immediately wake or change the shown sessions.
    if (reconnect) this.#resync(dial)
    this.#setState({ kind: 'open' })
  }

  #resync(dial: Dial): void {
    if (dial.resync) return
    dial.resync = this.#resyncShown(dial, [...this.#shownSessions])
  }

  async #resyncShown(dial: Dial, sessionIds: string[]): Promise<void> {
    try {
      const ready = await Promise.all(sessionIds.map(id => this.replayBarrier(id)))
      if (this.#dial !== dial || dial.ended || !ready.every(Boolean)) return
      const shown = sessionIds.filter(id => this.#shownSessions.has(id))
      for (const handler of this.#resyncHandlers) {
        if (this.#dial !== dial || dial.ended) return
        // Observers cannot mutate the next observer's ids or prevent it from hearing the resync.
        try { handler([...shown]) } catch { /* observers own their errors */ }
      }
    } finally {
      dial.resync = undefined
    }
  }

  #createSocket(url: string): WebSocket {
    const pending = this.#socket
    // Never throw here: the vendored client would stay `connecting` and skip every later connect().
    if (!pending) return failedSocket()
    const { dial } = pending
    let socket: WebSocket
    try {
      socket = this.#openSocket(url, pending.protocols, pending.headers)
    } catch {
      dial.openFailed = true
      return failedSocket()
    }
    dial.socketAt = Date.now()
    // Added before the vendored client's own listeners, so they have run when it reports the end.
    socket.addEventListener('error', event => {
      const message = (event as Event & { message?: unknown }).message
      if (dial.openedAt === undefined && typeof message === 'string') dial.errorText = message
    })
    socket.addEventListener('close', event => {
      dial.closeCode ??= event.code
      if (dial.openedAt === undefined && typeof event.reason === 'string') dial.closeReason = event.reason
    })
    return socket
  }

  /** The vendored client reports the current socket's close, before or after it opened. */
  #socketClosed(code: number): void {
    const dial = this.#dial
    if (!dial || dial.ended || dial.socketAt === undefined) return
    dial.closeCode ??= code
    this.#endDial(dial, dial.openedAt === undefined ? this.#handshakeEnd(dial) : closeEnd(code))
  }

  /** Why a socket that never opened ended. */
  #handshakeEnd(dial: Dial): DialEnd {
    if (dial.openFailed) return { kind: 'networkLost', cause: 'the socket could not be opened' }
    if (isRefusedHandshake(dial.errorText) || isRefusedHandshake(dial.closeReason)) return { kind: 'upgradeRefused' }
    // Before the close code: on a timeout the vendored client closes the socket itself.
    if (dial.socketAt !== undefined && Date.now() - dial.socketAt >= CONNECT_TIMEOUT_MS) {
      return { kind: 'networkLost', cause: 'the gateway did not answer in time' }
    }
    // 1006 is no close frame at all: a failed connection, not an answer.
    if (dial.closeCode !== undefined && dial.closeCode !== 1006) return closeEnd(dial.closeCode)
    return { kind: 'networkLost', cause: 'the connection to the gateway failed' }
  }

  #endDial(dial: Dial, end: DialEnd): void {
    if (dial.ended || this.#dial !== dial) return
    dial.ended = true
    dial.wake?.abort()
    // A socket that stayed open was a success: the next dial starts a new series.
    if (dial.openedAt !== undefined && Date.now() - dial.openedAt >= STABLE_OPEN_MS) this.#failures = 0
    else this.#failures += 1
    if (end.kind === 'ticketRefused' || end.kind === 'upgradeRefused') this.#checkAuth = true
    const retryInMs = end.kind === 'unavailable' ? RETRY_CAP_MS : this.#jitter()
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      void this.#connect()
    }, retryInMs)
    // Observers may call wake() or stop() immediately; they must see the timer to cancel it.
    this.#setState({ kind: 'waiting', retryInMs, last: end })
  }

  /** Full jitter: uniform in [0, min(cap, base × 2^(failures − 1))), and [0, base) after a success. */
  #jitter(): number {
    const ceiling = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.max(0, this.#failures - 1))
    return Math.floor(this.#random() * ceiling)
  }

  #signInRequired(): void {
    this.#halt()
    this.#setState({ kind: 'signInRequired' })
  }

  /** Ends the loop: no dial in progress, no timer, no socket. */
  #halt(): void {
    clearTimeout(this.#timer)
    this.#timer = undefined
    const dial = this.#dial
    if (dial) {
      dial.ended = true
      dial.wake?.abort()
    }
    this.#dial = undefined
    this.#socket = undefined
    this.#client.close()
  }

  #setState(state: ConnectionState): void {
    this.#state = state
    for (const handler of this.#stateHandlers) this.#notify(handler)
  }

  #notify(handler: (state: ConnectionState) => void): void {
    // A failing observer must not stop the loop or keep the others from hearing of the change.
    try { handler(this.#state) } catch { /* observers own their errors */ }
  }
}

function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  return reason instanceof Error ? reason : Object.assign(new Error('Aborted'), { name: 'AbortError' })
}

/**
 * A socket that never opens: its error reaches the vendored client's listeners, which it adds after
 * this returns. Built from plain objects, since the Hermes engine need not provide EventTarget or
 * Event, and this is the path that keeps the vendored client from staying `connecting`.
 */
function failedSocket(): WebSocket {
  const listeners = new Map<string, Set<(event: { type: string }) => void>>()
  const socket = {
    readyState: 3,
    send: () => { throw new Error('socket is not open') },
    close: () => {},
    addEventListener: (type: string, listener: (event: { type: string }) => void) => {
      let set = listeners.get(type)
      if (!set) listeners.set(type, set = new Set())
      set.add(listener)
    },
    removeEventListener: (type: string, listener: (event: { type: string }) => void) => {
      listeners.get(type)?.delete(listener)
    }
  }
  queueMicrotask(() => {
    for (const listener of [...listeners.get('error') ?? []]) listener({ type: 'error' })
  })
  return socket as unknown as WebSocket
}
