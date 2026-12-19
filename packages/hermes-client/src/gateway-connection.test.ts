import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APPROVAL_RESPOND_TIMEOUT_MS,
  CONNECT_TIMEOUT_MS,
  type ConnectionState,
  type DialEnd,
  GatewayConnection,
  type GatewayEvent,
  HermesError,
  type HermesErrorDetail,
  REQUEST_TIMEOUT_MS,
  RETRY_BASE_MS,
  RETRY_CAP_MS,
  STABLE_OPEN_MS,
  WAKE_PROBE_TIMEOUT_MS
} from './gateway'
import { DEFAULT_HEARTBEAT_DEADLINE_MS, DEFAULT_HEARTBEAT_INTERVAL_MS } from '@xolo/hermes-vendored/json-rpc-channel'
import { LIVENESS_PROBE_TIMEOUT_MS, LIVENESS_REPROBE_DELAY_MS } from '@xolo/hermes-vendored/gateway-liveness-policy'
import { FakeGateway, FakeHostApi, type Frame, NO_ANSWER, RpcFailure } from './testing'

let gateway: FakeGateway
let host: FakeHostApi
let states: ConnectionState[]

function connection(random: () => number = () => 0.5) {
  const conn = new GatewayConnection(host, gateway.opener, { random })
  conn.onState(state => states.push(state))
  return conn
}

/** Lets pending promises and microtasks run, without moving the clock. */
const settle = () => vi.advanceTimersByTimeAsync(0)

async function failure(promise: Promise<unknown>): Promise<HermesErrorDetail> {
  const error: unknown = await promise.catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(HermesError)
  return (error as HermesError).detail
}

function lastEnd(conn: GatewayConnection): DialEnd {
  const state = conn.state
  if (state.kind !== 'waiting') throw new Error(`expected waiting, got ${state.kind}`)
  return state.last
}

async function opened(conn: GatewayConnection) {
  conn.start()
  await settle()
  expect(conn.state).toEqual({ kind: 'open' })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-07T12:00:00Z'))
  gateway = new FakeGateway()
  host = new FakeHostApi()
  states = []
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('one dial', () => {
  it('sends the ticket only as a subprotocol, with socketPrep’s URL and headers', async () => {
    const conn = connection()
    await opened(conn)
    expect(host.calls).toEqual(['mintTicket', 'socketPrep'])
    expect(gateway.sockets).toHaveLength(1)
    const socket = gateway.last
    expect(socket.protocols).toEqual(['hermes-gateway-v1', 'hermes-gateway-ticket.ticket-1'])
    expect(socket.url).toBe('wss://host.example/team/api/ws')
    expect(socket.url).not.toContain('ticket-1')
    expect(socket.headers).toEqual({ 'CF-Access-Client-Id': 'proxy-id' })
    expect(states).toEqual([{ kind: 'idle' }, { kind: 'connecting', attempt: 1 }, { kind: 'open' }])
    expect(JSON.stringify(states)).not.toContain('ticket-1')
  })

  it('with urlToken offers no subprotocol, and uses the URL socketPrep returned', async () => {
    host.mints.push({ kind: 'urlToken' })
    host.prep = { url: 'wss://host.example/api/ws?token=session-token', headers: {} }
    await opened(connection())
    expect(gateway.last.protocols).toEqual([])
    expect(gateway.last.url).toBe('wss://host.example/api/ws?token=session-token')
  })

  it('mints a fresh ticket for every dial', async () => {
    const conn = connection()
    await opened(conn)
    gateway.last.serverClose(1012)
    await vi.advanceTimersByTimeAsync(RETRY_CAP_MS)
    expect(conn.state).toEqual({ kind: 'open' })
    expect(gateway.sockets.map(socket => socket.protocols[1])).toEqual([
      'hermes-gateway-ticket.ticket-1', 'hermes-gateway-ticket.ticket-2'
    ])
  })

  it('passes gateway events through, gateway.ready included', async () => {
    const conn = connection()
    const events: GatewayEvent[] = []
    conn.onEvent(event => events.push(event))
    await opened(conn)
    expect(events.map(event => event.type)).toEqual(['gateway.ready'])
    expect(await conn.replayBarrier('no-such-session')).toBe(true)
  })

  describe('maps every end to its DialEnd', () => {
    const closes: Array<[number, DialEnd]> = [
      [4401, { kind: 'upgradeRefused' }],
      [4403, { kind: 'upgradeRefused' }],
      [4408, { kind: 'upgradeRefused' }],
      [4404, { kind: 'unavailable' }],
      [1013, { kind: 'tryLater' }],
      [1012, { kind: 'tryLater' }],
      [1001, { kind: 'tryLater' }],
      // SessionRelay accepts the upgrade before it dials the gateway, so these follow an open.
      [4513, { kind: 'tryLater' }],
      [4514, { kind: 'tryLater' }],
      [1000, { kind: 'networkLost', cause: 'closed with code 1000' }],
      [1006, { kind: 'networkLost', cause: 'closed with code 1006' }],
      [1011, { kind: 'networkLost', cause: 'closed with code 1011' }]
    ]

    it.each(closes)('close %i on an open socket', async (code, end) => {
      const conn = connection()
      await opened(conn)
      gateway.last.serverClose(code)
      expect(lastEnd(conn)).toEqual(end)
    })

    it.each(closes.filter(([code]) => code !== 1006))('close %i during the handshake', async (code, end) => {
      gateway.behaviour = 'manual'
      const conn = connection()
      conn.start()
      await settle()
      gateway.last.serverClose(code)
      await settle()
      expect(lastEnd(conn)).toEqual(end)
    })

    it.each([401, 403])('a handshake answered with HTTP %i is upgradeRefused', async status => {
      gateway.behaviour = 'manual'
      const conn = connection()
      conn.start()
      await settle()
      gateway.last.refuse(status)
      await settle()
      expect(lastEnd(conn)).toEqual({ kind: 'upgradeRefused' })
    })

    it('never repeats the platform’s text, which may hold the URL and its token (§8)', async () => {
      host.mints.push({ kind: 'urlToken' })
      host.prep = { url: 'wss://host.example/api/ws?token=session-token', headers: {} }
      gateway.behaviour = 'manual'
      const conn = connection()
      conn.start()
      await settle()
      const text = `Failed to connect to ${gateway.last.url}`
      gateway.last.dispatchEvent(Object.assign(new Event('error'), { message: text }))
      gateway.last.serverClose(1006, text)
      await settle()
      expect(lastEnd(conn)).toEqual({ kind: 'networkLost', cause: 'the connection to the gateway failed' })
      expect(JSON.stringify(states)).not.toContain('session-token')
    })

    it('a handshake that fails without detail is networkLost', async () => {
      gateway.behaviour = 'manual'
      const conn = connection()
      conn.start()
      await settle()
      gateway.last.fail()
      await settle()
      expect(lastEnd(conn)).toEqual({ kind: 'networkLost', cause: 'the connection to the gateway failed' })
    })

    it('a handshake that never completes is networkLost after the connect timeout', async () => {
      gateway.behaviour = 'manual'
      const conn = connection()
      conn.start()
      await settle()
      await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS - 1)
      expect(conn.state).toEqual({ kind: 'connecting', attempt: 1 })
      await vi.advanceTimersByTimeAsync(1)
      expect(lastEnd(conn)).toEqual({ kind: 'networkLost', cause: 'the gateway did not answer in time' })
      expect(gateway.last.closedByClient).toBeDefined()
    })

    it('a SocketOpener that throws is networkLost, and the next dial still opens', async () => {
      // As on the Hermes engine, which need not have them: the stand-in socket must not use them.
      vi.stubGlobal('EventTarget', undefined)
      vi.stubGlobal('Event', undefined)
      let throwOnce = true
      const conn = new GatewayConnection(host, (url, protocols, headers) => {
        if (throwOnce) {
          throwOnce = false
          throw new Error('SyntaxError: invalid subprotocol')
        }
        return gateway.opener(url, protocols, headers)
      }, { random: () => 0.5 })
      conn.start()
      await settle()
      expect(lastEnd(conn)).toEqual({ kind: 'networkLost', cause: 'the socket could not be opened' })
      vi.unstubAllGlobals()
      await vi.advanceTimersByTimeAsync(RETRY_BASE_MS)
      expect(conn.state).toEqual({ kind: 'open' })
      expect(gateway.sockets).toHaveLength(1)
    })

    const mints: Array<[string, Error, DialEnd]> = [
      ['401', new HermesError({ kind: 'unauthorized' }), { kind: 'ticketRefused' }],
      ['403', new HermesError({ kind: 'unexpected', status: 403 }), { kind: 'ticketRefused' }],
      ['5xx', new HermesError({ kind: 'server', status: 502 }), { kind: 'tryLater' }],
      ['429', new HermesError({ kind: 'rateLimited' }), { kind: 'tryLater' }],
      ['unreachable', new HermesError({ kind: 'unreachable', cause: 'offline' }), { kind: 'networkLost', cause: 'offline' }],
      ['a broken HostApi', new Error('ipc failed'), { kind: 'networkLost', cause: 'the host API call failed' }]
    ]

    it.each(mints)('mint failure: %s', async (_name, error, end) => {
      host.mints.push(error)
      const conn = connection()
      conn.start()
      await settle()
      expect(lastEnd(conn)).toEqual(end)
      expect(gateway.sockets).toHaveLength(0)
    })

    it('heartbeat loss is heartbeatLost', async () => {
      const conn = connection()
      await opened(conn)
      gateway.answerPings = false
      // The vendored client pings every 15 s and gives up 45 s after the last sign of life.
      await vi.advanceTimersByTimeAsync(44_999)
      expect(conn.state).toEqual({ kind: 'open' })
      await vi.advanceTimersByTimeAsync(1)
      expect(lastEnd(conn)).toEqual({ kind: 'heartbeatLost' })
      expect(gateway.sockets[0]?.closedByClient).toBeDefined()
    })

    describe('the stall probe', () => {
      // The vendored channel pings every 15 s. A call still waiting at a tick, with the previous
      // ping unanswered and 15 s of total silence, sends one `gateway.ping` probe with a 5 s budget.
      const STALL_PROBE_AT_MS = 2 * DEFAULT_HEARTBEAT_INTERVAL_MS
      // The probe is a request like any other. Heartbeat pings carry the vendored channel's own
      // `heartbeat-<n>` ids, an internal detail: if a re-pin changes that prefix, update this.
      const isProbe = (frame: Frame) => frame.method === 'gateway.ping' && !String(frame.id).startsWith('heartbeat-')

      it('ends a dial with a call waiting as heartbeatLost, 10 s before the heartbeat deadline', async () => {
        gateway.handle('session.resume', () => NO_ANSWER)
        const conn = connection()
        await opened(conn)
        gateway.answerPings = false
        const call = failure(conn.request('session.resume', { session_id: 's1' }))
        await vi.advanceTimersByTimeAsync(STALL_PROBE_AT_MS)
        const probes = gateway.last.sent.filter(isProbe)
        expect(probes).toHaveLength(1)
        await vi.advanceTimersByTimeAsync(LIVENESS_PROBE_TIMEOUT_MS - 1)
        expect(conn.state).toEqual({ kind: 'open' })
        await vi.advanceTimersByTimeAsync(1)
        expect(lastEnd(conn)).toEqual({ kind: 'heartbeatLost' })
        expect(STALL_PROBE_AT_MS + LIVENESS_PROBE_TIMEOUT_MS).toBeLessThan(DEFAULT_HEARTBEAT_DEADLINE_MS)
        expect(gateway.sockets[0]?.closedByClient).toBeDefined()
        // Calls are never carried across a reconnect.
        expect(await call).toEqual({ kind: 'notConnected' })
      })

      it('with a working session survives the first unanswered probe and ends on the second', async () => {
        gateway.handle('session.resume', () => NO_ANSWER)
        const conn = connection()
        await opened(conn)
        conn.setWorkingSessions(['run-1'])
        gateway.answerPings = false
        const call = failure(conn.request('session.resume', { session_id: 's1' }))
        await vi.advanceTimersByTimeAsync(STALL_PROBE_AT_MS)
        expect(gateway.last.sent.filter(isProbe)).toHaveLength(1)
        await vi.advanceTimersByTimeAsync(LIVENESS_PROBE_TIMEOUT_MS)
        expect(conn.state).toEqual({ kind: 'open' })
        expect(gateway.sockets).toHaveLength(1)
        await vi.advanceTimersByTimeAsync(LIVENESS_REPROBE_DELAY_MS)
        expect(gateway.last.sent.filter(isProbe)).toHaveLength(2)
        await vi.advanceTimersByTimeAsync(LIVENESS_PROBE_TIMEOUT_MS - 1)
        expect(conn.state).toEqual({ kind: 'open' })
        await vi.advanceTimersByTimeAsync(1)
        expect(lastEnd(conn)).toEqual({ kind: 'heartbeatLost' })
        expect(gateway.sockets[0]?.closedByClient).toBeDefined()
        expect(await call).toEqual({ kind: 'notConnected' })
      })

      it('counts distinct ids and copies them, so later changes to the array do not matter', async () => {
        gateway.handle('session.resume', () => NO_ANSWER)
        const conn = connection()
        await opened(conn)
        const ids = ['run-1', 'run-1']
        conn.setWorkingSessions(ids)
        ids.length = 0
        gateway.answerPings = false
        void conn.request('session.resume', { session_id: 's1' }).catch(() => undefined)
        await vi.advanceTimersByTimeAsync(STALL_PROBE_AT_MS + LIVENESS_PROBE_TIMEOUT_MS)
        // Still open after the first probe timed out: the copied set held its one id.
        expect(conn.state).toEqual({ kind: 'open' })
        expect(gateway.sockets).toHaveLength(1)
        conn.setWorkingSessions([])
        await vi.advanceTimersByTimeAsync(LIVENESS_REPROBE_DELAY_MS + LIVENESS_PROBE_TIMEOUT_MS)
        expect(lastEnd(conn)).toEqual({ kind: 'heartbeatLost' })
      })

      it('keeps a socket whose probe is answered, even while its heartbeat pings are not', async () => {
        gateway.handle('session.resume', () => NO_ANSWER)
        const conn = connection()
        await opened(conn)
        gateway.answerPings = false
        void conn.request('session.resume', { session_id: 's1' }).catch(() => undefined)
        await vi.advanceTimersByTimeAsync(STALL_PROBE_AT_MS)
        const probe = gateway.last.sent.find(isProbe)
        gateway.last.push({ jsonrpc: '2.0', id: probe?.id, result: { pong: true } })
        await vi.advanceTimersByTimeAsync(LIVENESS_PROBE_TIMEOUT_MS)
        expect(conn.state).toEqual({ kind: 'open' })
        expect(gateway.sockets).toHaveLength(1)
      })

      it('shares the dial’s end with a wake probe: one redial, never two', async () => {
        gateway.handle('session.resume', () => NO_ANSWER)
        const conn = connection()
        await opened(conn)
        gateway.answerPings = false
        void conn.request('session.resume', { session_id: 's1' }).catch(() => undefined)
        await vi.advanceTimersByTimeAsync(STALL_PROBE_AT_MS)
        expect(gateway.last.sent.filter(isProbe)).toHaveLength(1)
        // The app wakes while the stall probe waits: the 2 s wake probe decides first.
        conn.wake()
        await vi.advanceTimersByTimeAsync(WAKE_PROBE_TIMEOUT_MS)
        expect(gateway.sockets).toHaveLength(2)
        expect(conn.state).toEqual({ kind: 'open' })
        gateway.answerPings = true
        // The stall probe's own deadline passes on the old socket and changes nothing.
        await vi.advanceTimersByTimeAsync(LIVENESS_PROBE_TIMEOUT_MS)
        expect(gateway.sockets).toHaveLength(2)
        expect(conn.state).toEqual({ kind: 'open' })
        expect(states.filter(state => state.kind === 'waiting')).toEqual([])
      })
    })

    it('answered pings keep the socket open', async () => {
      const conn = connection()
      await opened(conn)
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(conn.state).toEqual({ kind: 'open' })
      expect(gateway.sockets).toHaveLength(1)
    })
  })
})

describe('the loop', () => {
  it('keeps every delay within the full-jitter bounds, up to the cap', async () => {
    const draws = [0.999999, 0, 0.5, 0.999999, 0.25, 0.999999, 0.999999, 0.999999, 0.999999]
    gateway.behaviour = 'manual'
    const conn = connection(() => draws.shift() ?? 0.999999)
    conn.start()
    const delays: number[] = []
    for (let attempt = 1; attempt <= 9; attempt++) {
      await settle()
      expect(conn.state).toEqual({ kind: 'connecting', attempt })
      // The failure is reported synchronously; settling now would already run a 0 ms retry.
      gateway.last.fail()
      const state = conn.state
      if (state.kind !== 'waiting') throw new Error('expected waiting')
      const ceiling = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** (attempt - 1))
      expect(state.retryInMs).toBeGreaterThanOrEqual(0)
      expect(state.retryInMs).toBeLessThan(ceiling)
      delays.push(state.retryInMs)
      await vi.advanceTimersByTimeAsync(state.retryInMs)
    }
    expect(delays).toEqual([299, 0, 600, 2399, 1200, 9599, 14999, 14999, 14999])
  })

  it('waits until the delay has passed before dialling again', async () => {
    host.mints.push(new HermesError({ kind: 'server', status: 503 }))
    const conn = connection(() => 0.5)
    conn.start()
    await settle()
    expect(conn.state).toEqual({ kind: 'waiting', retryInMs: 150, last: { kind: 'tryLater' } })
    await vi.advanceTimersByTimeAsync(149)
    expect(host.calls).toEqual(['mintTicket'])
    await vi.advanceTimersByTimeAsync(1)
    expect(host.calls).toEqual(['mintTicket', 'mintTicket', 'socketPrep'])
    expect(conn.state).toEqual({ kind: 'open' })
  })

  it('waits at the cap when the gateway is unavailable', async () => {
    const conn = connection(() => 0)
    await opened(conn)
    gateway.last.serverClose(4404)
    expect(conn.state).toEqual({ kind: 'waiting', retryInMs: RETRY_CAP_MS, last: { kind: 'unavailable' } })
  })

  it('backs off from a relay that accepts, then cannot reach its gateway, without asking for auth', async () => {
    const conn = connection(() => 0.999999)
    await opened(conn)
    // SessionRelay accepts the upgrade, fails to dial the gateway, and closes with 4513 at once.
    gateway.last.serverClose(4513, 'gateway_unavailable: not_running')
    expect(conn.state).toEqual({ kind: 'waiting', retryInMs: 299, last: { kind: 'tryLater' } })
    await vi.advanceTimersByTimeAsync(299)
    gateway.last.serverClose(4513, 'gateway_unavailable: not_running')
    // Open for no time at all is not a success: the delays keep growing.
    expect(conn.state).toEqual({ kind: 'waiting', retryInMs: 599, last: { kind: 'tryLater' } })
    await vi.advanceTimersByTimeAsync(599)
    gateway.last.serverClose(4514)
    expect(conn.state).toEqual({ kind: 'waiting', retryInMs: 1199, last: { kind: 'tryLater' } })
    await vi.advanceTimersByTimeAsync(1199)
    expect(conn.state).toEqual({ kind: 'open' })
    expect(host.calls).not.toContain('authState')
  })

  it('resets the attempt counter after a socket stayed open for 5 s', async () => {
    const conn = connection(() => 0.999999)
    await opened(conn)
    gateway.last.serverClose(1006)
    expect(conn.state).toMatchObject({ retryInMs: 299 })
    await vi.advanceTimersByTimeAsync(299)
    expect(states.at(-2)).toEqual({ kind: 'connecting', attempt: 2 })
    // Open for less than 5 s: the counter keeps going.
    await vi.advanceTimersByTimeAsync(STABLE_OPEN_MS - 1)
    gateway.last.serverClose(1006)
    expect(conn.state).toMatchObject({ retryInMs: 599 })
    await vi.advanceTimersByTimeAsync(599)
    expect(states.at(-2)).toEqual({ kind: 'connecting', attempt: 3 })
    // Open for 5 s: back to the first delay and the first attempt.
    await vi.advanceTimersByTimeAsync(STABLE_OPEN_MS)
    gateway.last.serverClose(1006)
    expect(conn.state).toMatchObject({ retryInMs: 299 })
    await vi.advanceTimersByTimeAsync(299)
    expect(states.at(-2)).toEqual({ kind: 'connecting', attempt: 1 })
    expect(conn.state).toEqual({ kind: 'open' })
  })

  describe('after a refusal', () => {
    const refusals: Array<[string, (conn: GatewayConnection) => Promise<void>]> = [
      ['a refused mint', async conn => {
        host.mints.push(new HermesError({ kind: 'unauthorized' }))
        conn.start()
        await settle()
      }],
      ['a refused upgrade', async conn => {
        await opened(conn)
        gateway.last.serverClose(4401)
      }]
    ]

    // With the jitter at 0.5, the first retry comes after half the base delay.
    const retry = RETRY_BASE_MS / 2

    it.each(refusals)('%s: asks for the auth state before the next mint', async (_name, refuse) => {
      const conn = connection()
      await refuse(conn)
      host.calls.length = 0
      await vi.advanceTimersByTimeAsync(retry)
      expect(host.calls).toEqual(['authState', 'mintTicket', 'socketPrep'])
      expect(conn.state).toEqual({ kind: 'open' })
    })

    it.each(refusals)('%s: signed out moves to signInRequired and the loop stops', async (_name, refuse) => {
      const conn = connection()
      await refuse(conn)
      host.auth = { kind: 'expired' }
      host.calls.length = 0
      const sockets = gateway.sockets.length
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(conn.state).toEqual({ kind: 'signInRequired' })
      expect(host.calls).toEqual(['authState'])
      expect(gateway.sockets).toHaveLength(sockets)
    })

    it.each(refusals)('%s: sessionExpired from the next mint moves to signInRequired', async (_name, refuse) => {
      const conn = connection()
      await refuse(conn)
      host.mints.push(new HermesError({ kind: 'sessionExpired' }))
      host.calls.length = 0
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(conn.state).toEqual({ kind: 'signInRequired' })
      expect(host.calls).toEqual(['authState', 'mintTicket'])
    })

    it('asks only once: the dial after a refused one that then failed otherwise does not', async () => {
      const conn = connection()
      await opened(conn)
      gateway.last.serverClose(4401)
      host.mints.push(new HermesError({ kind: 'server', status: 502 }))
      host.calls.length = 0
      await vi.advanceTimersByTimeAsync(retry)
      expect(lastEnd(conn)).toEqual({ kind: 'tryLater' })
      await vi.advanceTimersByTimeAsync(RETRY_BASE_MS)
      expect(host.calls).toEqual(['authState', 'mintTicket', 'mintTicket', 'socketPrep'])
    })
  })

  it('asks for the auth state again when asking failed', async () => {
    const conn = connection()
    await opened(conn)
    gateway.last.serverClose(4401)
    host.auth = new Error('ipc failed')
    host.calls.length = 0
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS / 2)
    expect(lastEnd(conn)).toEqual({ kind: 'networkLost', cause: 'the host API call failed' })
    host.auth = { kind: 'signedIn', identity: { userId: 'user-1', provider: 'password' } }
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS)
    expect(host.calls).toEqual(['authState', 'authState', 'mintTicket', 'socketPrep'])
    expect(conn.state).toEqual({ kind: 'open' })
  })

  it('does not ask for the auth state after an end that is not a refusal', async () => {
    const conn = connection(() => 0)
    await opened(conn)
    gateway.last.serverClose(1013)
    host.calls.length = 0
    await settle()
    expect(host.calls).toEqual(['mintTicket', 'socketPrep'])
  })

  it('sessionExpired from any mint moves to signInRequired; start() begins again after sign-in', async () => {
    host.mints.push(new HermesError({ kind: 'sessionExpired' }))
    const conn = connection()
    conn.start()
    await settle()
    expect(conn.state).toEqual({ kind: 'signInRequired' })
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(gateway.sockets).toHaveLength(0)
    conn.start()
    await settle()
    expect(conn.state).toEqual({ kind: 'open' })
  })

  it('start() is idempotent', async () => {
    const conn = connection()
    conn.start()
    conn.start()
    await settle()
    conn.start()
    await settle()
    expect(gateway.sockets).toHaveLength(1)
    expect(host.calls).toEqual(['mintTicket', 'socketPrep'])
  })

  it('stop() closes the socket and stays closed', async () => {
    const conn = connection()
    await opened(conn)
    conn.stop()
    expect(conn.state).toEqual({ kind: 'stopped' })
    expect(gateway.last.closedByClient).toBeDefined()
    conn.start()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(conn.state).toEqual({ kind: 'stopped' })
    expect(gateway.sockets).toHaveLength(1)
    expect(states.map(state => state.kind)).toEqual(['idle', 'connecting', 'open', 'stopped'])
  })

  it('stop() while waiting cancels the next dial', async () => {
    const conn = connection()
    await opened(conn)
    gateway.last.serverClose(1012)
    conn.stop()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(gateway.sockets).toHaveLength(1)
    expect(conn.state).toEqual({ kind: 'stopped' })
  })

  it('stop() during a mint opens no socket', async () => {
    const conn = connection()
    conn.start()
    conn.stop()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(gateway.sockets).toHaveLength(0)
    expect(conn.state).toEqual({ kind: 'stopped' })
  })

  it('stop() during the handshake ends the dial', async () => {
    gateway.behaviour = 'manual'
    const conn = connection()
    conn.start()
    await settle()
    conn.stop()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(gateway.sockets).toHaveLength(1)
    expect(gateway.last.closedByClient).toBeDefined()
    expect(conn.state).toEqual({ kind: 'stopped' })
  })

  it('a throwing state observer does not stop the loop or the other observers', async () => {
    const conn = connection()
    conn.onState(() => { throw new Error('observer failed') })
    await opened(conn)
    expect(states.at(-1)).toEqual({ kind: 'open' })
  })
})

describe('request', () => {
  it('fails at once with notConnected while the socket is down, and never queues the call', async () => {
    gateway.handle('session.list', () => ({ sessions: [] }))
    const conn = connection(() => 0.5)
    expect(await failure(conn.request('session.list'))).toEqual({ kind: 'notConnected' })
    await opened(conn)
    gateway.last.serverClose(1012)
    expect(await failure(conn.request('session.list'))).toEqual({ kind: 'notConnected' })
    await vi.advanceTimersByTimeAsync(RETRY_CAP_MS)
    expect(conn.state).toEqual({ kind: 'open' })
    expect(gateway.last.calls('session.list')).toEqual([])
  })

  it('passes the answer through', async () => {
    gateway.handle('session.list', params => ({ sessions: [], echo: params }))
    const conn = connection()
    await opened(conn)
    expect(await conn.request('session.list', { limit: 5 })).toEqual({ sessions: [], echo: { limit: 5 } })
  })

  it('a JSON-RPC error answer is rpc, with its code and message', async () => {
    gateway.handle('session.resume', () => { throw new RpcFailure(4004, 'session not found') })
    const conn = connection()
    await opened(conn)
    expect(await failure(conn.request('session.resume', { session_id: 's' })))
      .toEqual({ kind: 'rpc', code: 4004, message: 'session not found' })
  })

  it('no answer by the default deadline is timeout', async () => {
    gateway.handle('session.list', () => NO_ANSWER)
    const conn = connection()
    await opened(conn)
    const call = failure(conn.request('session.list'))
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    expect(await call).toEqual({ kind: 'timeout' })
  })

  it('no answer by a deadline the caller gave is timeout', async () => {
    gateway.handle('session.list', () => NO_ANSWER)
    const conn = connection()
    await opened(conn)
    const call = failure(conn.request('session.list', {}, { timeoutMs: 2_000 }))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await call).toEqual({ kind: 'timeout' })
  })

  it('approval.respond waits as long as Hermes Agent’s approval window', async () => {
    gateway.handle('approval.respond', () => NO_ANSWER)
    const conn = connection()
    await opened(conn)
    let settled = false
    const call = failure(conn.request('approval.respond', { choice: 'once' })).finally(() => { settled = true })
    await vi.advanceTimersByTimeAsync(APPROVAL_RESPOND_TIMEOUT_MS - 1)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await call).toEqual({ kind: 'timeout' })
  })

  it('a call whose socket drops before the answer is notConnected', async () => {
    gateway.handle('session.list', () => NO_ANSWER)
    const conn = connection()
    await opened(conn)
    const call = failure(conn.request('session.list'))
    gateway.last.serverClose(1006)
    expect(await call).toEqual({ kind: 'notConnected' })
  })

  it('a signal aborted before the call rejects with an AbortError, even while not connected', async () => {
    const conn = connection()
    const error: unknown = await conn.request('session.list', {}, { signal: AbortSignal.abort() })
      .catch((caught: unknown) => caught)
    expect(error).not.toBeInstanceOf(HermesError)
    expect((error as Error).name).toBe('AbortError')
  })

  it('an abort by the caller rejects with the AbortError, not a HermesError', async () => {
    gateway.handle('session.list', () => NO_ANSWER)
    const conn = connection()
    await opened(conn)
    const controller = new AbortController()
    const call = conn.request('session.list', {}, { signal: controller.signal }).catch((error: unknown) => error)
    controller.abort()
    const error = await call
    expect(error).not.toBeInstanceOf(HermesError)
    expect((error as Error).name).toBe('AbortError')
  })
})
