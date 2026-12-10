// A scripted Hermes Agent gateway behind a fake SocketOpener, and a fake HostApi, for testing
// GatewayConnection (design 0001 §9). Tests only: the sockets are built on the DOM's EventTarget,
// Event, CloseEvent and MessageEvent, which Node provides and React Native need not.
import type { SocketOpener } from '../adapters'
import type { AuthState } from '../auth-types'
import type { GatewayTicket, HostApi, SocketPrep } from '../host-api'

export interface Frame {
  jsonrpc?: string
  id?: string | number
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { code: number; message: string }
}

/** Thrown by a method handler to answer with a JSON-RPC error. */
export class RpcFailure extends Error {
  constructor(readonly code: number, message: string) {
    super(message)
  }
}

/** Never settles: the gateway does not answer that call. */
export const NO_ANSWER: unique symbol = Symbol('no answer')

type MethodHandler = (params: Record<string, unknown>) => unknown

/** One socket, as the client sees it; the methods below act as the server or the network. */
export class FakeSocket extends EventTarget {
  readyState = 0
  readonly sent: Frame[] = []
  /** The code the client closed the socket with, if it did. */
  closedByClient: number | undefined

  constructor(
    readonly url: string,
    readonly protocols: string[],
    readonly headers: Record<string, string>,
    private readonly gateway: FakeGateway
  ) {
    super()
  }

  send(text: string): void {
    if (this.readyState !== 1) throw new Error('socket is not open')
    const frame = JSON.parse(text) as Frame
    this.sent.push(frame)
    this.gateway.answer(this, frame)
  }

  close(code = 1000): void {
    if (this.readyState >= 2) return
    this.readyState = 3
    this.closedByClient = code
    // A browser reports a close the client asked for later, never inside close().
    queueMicrotask(() => this.dispatchEvent(new CloseEvent('close', { code })))
  }

  /** The upgrade succeeds, and the gateway says it is ready. */
  accept(): void {
    this.readyState = 1
    this.dispatchEvent(new Event('open'))
    this.push({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: this.gateway.ready } })
  }

  /**
   * The upgrade is answered with an HTTP status, as React Native on Android reports it: an error
   * event whose message names the status, then a close without a close frame.
   */
  refuse(status = 403): void {
    const text = `Expected HTTP 101 response but was '${status} Forbidden'`
    this.readyState = 3
    this.dispatchEvent(Object.assign(new Event('error'), { message: text }))
    this.dispatchEvent(new CloseEvent('close', { code: 1006, reason: text }))
  }

  /** The connection fails with no detail, as Chromium reports any failure. */
  fail(): void {
    this.readyState = 3
    this.dispatchEvent(new Event('error'))
    this.dispatchEvent(new CloseEvent('close', { code: 1006 }))
  }

  /** The server closes the socket with `code`, before or after it opened. */
  serverClose(code: number, reason = ''): void {
    this.readyState = 3
    this.dispatchEvent(new CloseEvent('close', { code, reason }))
  }

  push(frame: Frame): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) }))
  }

  /** Frames the client sent, without heartbeats. */
  calls(method?: string): Frame[] {
    return this.sent.filter(frame => frame.method !== 'gateway.ping' && (method === undefined || frame.method === method))
  }
}

export class FakeGateway {
  readonly sockets: FakeSocket[] = []
  /** `accept`: every new socket opens on its own, after the dial returns. `manual`: the test decides. */
  behaviour: 'accept' | 'manual' = 'accept'
  /**
   * gateway.ready's payload: the legacy backend's by default. A canonical gateway also advertises
   * `resumed_handshake: true`; give the test a `client.hello` handler then, or it answers -32601.
   */
  ready: Record<string, unknown> = { heartbeat: true, replay_epoch: 'epoch-1' }
  answerPings = true
  readonly #methods = new Map<string, MethodHandler>()

  readonly opener: SocketOpener = (url, protocols, headers) => {
    const socket = new FakeSocket(url, [...protocols], { ...headers }, this)
    this.sockets.push(socket)
    if (this.behaviour === 'accept') queueMicrotask(() => socket.accept())
    return socket as unknown as WebSocket
  }

  get last(): FakeSocket {
    const socket = this.sockets.at(-1)
    if (!socket) throw new Error('no socket was opened')
    return socket
  }

  /** Answer `method` with what `handler` returns; throw RpcFailure for an error, return NO_ANSWER for none. */
  handle(method: string, handler: MethodHandler): void {
    this.#methods.set(method, handler)
  }

  answer(socket: FakeSocket, frame: Frame): void {
    if (frame.id === undefined || frame.method === undefined) return
    const id = frame.id
    if (frame.method === 'gateway.ping') {
      if (this.answerPings) queueMicrotask(() => socket.push({ jsonrpc: '2.0', id, result: { pong: true } }))
      return
    }
    const handler = this.#methods.get(frame.method)
    let reply: Frame
    try {
      if (!handler) throw new RpcFailure(-32601, `unknown method: ${frame.method}`)
      const result = handler(frame.params ?? {})
      if (result === NO_ANSWER) return
      reply = { jsonrpc: '2.0', id, result }
    } catch (error) {
      if (!(error instanceof RpcFailure)) throw error
      reply = { jsonrpc: '2.0', id, error: { code: error.code, message: error.message } }
    }
    queueMicrotask(() => { if (socket.readyState === 1) socket.push(reply) })
  }
}

/**
 * A HostApi whose gateway half is scripted: each mint returns the next queued answer (a ticket,
 * `urlToken`, or an Error to throw), then numbered tickets. The rest is unused by the gateway.
 */
export class FakeHostApi implements HostApi {
  readonly mints: Array<GatewayTicket | Error> = []
  auth: AuthState | Error = { kind: 'signedIn', identity: { userId: 'user-1', provider: 'password' } }
  prep: SocketPrep = { url: 'wss://host.example/team/api/ws', headers: { 'CF-Access-Client-Id': 'proxy-id' } }
  /** Every gateway-related call, in order. */
  readonly calls: string[] = []
  #issued = 0

  async authState(): Promise<AuthState> {
    this.calls.push('authState')
    if (this.auth instanceof Error) throw this.auth
    return this.auth
  }

  async mintTicket(): Promise<GatewayTicket> {
    this.calls.push('mintTicket')
    const next = this.mints.shift()
    if (next instanceof Error) throw next
    return next ?? { kind: 'ticket', ticket: `ticket-${++this.#issued}`, expiresAt: Date.now() + 30_000 }
  }

  async socketPrep(): Promise<SocketPrep> {
    this.calls.push('socketPrep')
    return { url: this.prep.url, headers: { ...this.prep.headers } }
  }

  status(): never { throw new Error('not used by the gateway') }
  providers(): never { throw new Error('not used by the gateway') }
  signInWithBrowser(): never { throw new Error('not used by the gateway') }
  cancelSignIn(): never { throw new Error('not used by the gateway') }
  signInWithToken(): never { throw new Error('not used by the gateway') }
  signOut(): never { throw new Error('not used by the gateway') }
  request(): never { throw new Error('not used by the gateway') }
}
