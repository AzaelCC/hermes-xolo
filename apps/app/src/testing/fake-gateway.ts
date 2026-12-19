import { HermesError, type ConnectionState, type GatewayEvent, type ServerRequest } from '@xolo/hermes-client/gateway'
import type { HostApi } from '@xolo/hermes-client/host'
import { vi } from 'vitest'
import type { Gateway } from '../state/gateway'
import type { Lifecycle } from '../state/lifecycle'
import type { StoresPlatform } from '../state/provider'

type Answer = (params: Record<string, unknown>) => unknown

/** A GatewayConnection stand-in: the test drives its state, events and answers. */
export function fakeGateway(host?: HostApi) {
  let state: ConnectionState = { kind: 'idle' }
  const stateHandlers = new Set<(next: ConnectionState) => void>()
  const eventHandlers = new Set<(event: GatewayEvent) => void>()
  const resyncHandlers = new Set<(ids: string[]) => void>()
  const requestHandlers = new Set<(request: ServerRequest) => boolean | void>()
  const answers = new Map<string, Answer>()

  function setState(next: ConnectionState): void {
    state = next
    for (const handler of [...stateHandlers]) handler(state)
  }

  const subscribe = <T>(set: Set<T>, handler: T) => {
    set.add(handler)
    return () => { set.delete(handler) }
  }

  const request = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
    if (state.kind !== 'open') throw new HermesError({ kind: 'notConnected' })
    const answer = answers.get(method)
    if (!answer) throw new HermesError({ kind: 'rpc', code: -32601, message: 'no answer in this test' })
    return answer(params)
  })

  const gateway = {
    get state() { return state },
    request: request as unknown as Gateway['request'],
    onEvent: (handler: (event: GatewayEvent) => void) => subscribe(eventHandlers, handler),
    onRequest: (handler: (req: ServerRequest) => boolean | void) => subscribe(requestHandlers, handler),
    onResync: (handler: (ids: string[]) => void) => subscribe(resyncHandlers, handler),
    onState(handler: (next: ConnectionState) => void) {
      stateHandlers.add(handler)
      handler(state)
      return () => { stateHandlers.delete(handler) }
    },
    setShownSessions: vi.fn((_ids: readonly string[]) => {}),
    setWorkingSessions: vi.fn((_ids: readonly string[]) => {}),
    start: vi.fn(() => { if (state.kind === 'idle' || state.kind === 'signInRequired') setState({ kind: 'connecting', attempt: 1 }) }),
    stop: vi.fn(() => setState({ kind: 'stopped' })),
    wake: vi.fn(() => {})
  } satisfies Gateway

  return {
    gateway,
    host,
    request,
    setState,
    open: () => setState({ kind: 'open' }),
    drop: () => setState({ kind: 'waiting', retryInMs: 100, last: { kind: 'networkLost', cause: 'test' } }),
    answer(method: string, answer: Answer) { answers.set(method, answer) },
    emit(event: GatewayEvent) { for (const handler of [...eventHandlers]) handler(event) },
    resync(ids: string[]) { for (const handler of [...resyncHandlers]) handler(ids) },
    /** Delivers a server request; returns what the handlers answered. */
    serverRequest(method: string, params: Record<string, unknown>) {
      const respond = vi.fn((_result: Record<string, unknown>) => true)
      const fail = vi.fn((_code: number, _message: string) => true)
      const req: ServerRequest = { id: `req-${method}`, method, params, respond, fail }
      const handled = [...requestHandlers].some(handler => handler(req) !== false)
      return { handled, respond, fail }
    }
  }
}

export type FakeGateway = ReturnType<typeof fakeGateway>

/** A platform whose connections are fakes, recorded in build order. */
export function fakePlatform() {
  const built: FakeGateway[] = []
  let ids = 0
  let lifecycle: Lifecycle | undefined
  const platform: StoresPlatform = {
    buildGateway: host => {
      const fake = fakeGateway(host)
      built.push(fake)
      return fake.gateway
    },
    randomId: () => `id-${++ids}`,
    watchLifecycle: next => {
      lifecycle = next
      return () => { lifecycle = undefined }
    }
  }
  return {
    platform,
    built,
    /** The latest connection built. */
    latest(): FakeGateway {
      const fake = built.at(-1)
      if (!fake) throw new Error('No connection was built.')
      return fake
    },
    lifecycle(): Lifecycle {
      if (!lifecycle) throw new Error('The lifecycle is not watched.')
      return lifecycle
    }
  }
}
