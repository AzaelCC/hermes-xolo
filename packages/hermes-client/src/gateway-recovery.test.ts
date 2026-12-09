import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ConnectionState, GatewayConnection, type GatewayEvent, HermesError, WAKE_PROBE_TIMEOUT_MS } from './gateway'
import { FakeGateway, FakeHostApi, type FakeSocket, NO_ANSWER } from './testing'

const settle = () => vi.advanceTimersByTimeAsync(0)
const delta = (sessionId: string, seq: number): GatewayEvent => ({
  type: 'message.delta', session_id: sessionId, seq, payload: { text: String(seq) }
})
const push = (socket: FakeSocket, event: GatewayEvent) => {
  socket.push({ jsonrpc: '2.0', method: 'event', params: { ...event } })
}

let gateway: FakeGateway
let conn: GatewayConnection
let resyncs: string[][]
let events: GatewayEvent[]

async function open() {
  conn.start()
  await settle()
  expect(conn.state.kind).toBe('open')
}

async function reconnect() {
  gateway.last.serverClose(1006)
  const state = conn.state
  if (state.kind !== 'waiting') throw new Error('expected a retry delay')
  await vi.advanceTimersByTimeAsync(state.retryInMs)
  expect(conn.state.kind).toBe('open')
}

function replyReplay(sessionId: string, result: unknown, socket = gateway.last) {
  const call = socket.calls('session.events.since').find(frame => frame.params?.session_id === sessionId)
  if (!call) throw new Error(`no replay for ${sessionId}`)
  socket.push({ jsonrpc: '2.0', id: call.id, result })
}

beforeEach(() => {
  vi.useFakeTimers()
  gateway = new FakeGateway()
  conn = new GatewayConnection(new FakeHostApi(), gateway.opener, { random: () => 0.5 })
  resyncs = []
  events = []
  conn.onResync(ids => resyncs.push(ids))
  conn.onEvent(event => events.push(event))
  conn.setShownSessions(['shown'])
})
afterEach(() => { conn.stop(); vi.useRealTimers() })

describe('reconnect resync', () => {
  it('does not resync the first connection; resyncs a session with no cursor on every reconnect', async () => {
    await open()
    expect(resyncs).toEqual([])
    await reconnect()
    expect(gateway.last.calls('session.events.since')).toEqual([])
    expect(resyncs).toEqual([['shown']])
    await reconnect()
    expect(resyncs).toEqual([['shown'], ['shown']])
  })

  it('replays a short drop once, flushes parked live frames, then resyncs', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect() // 150 ms, within the default 20 s orphan grace.
    expect(resyncs).toEqual([])
    const order: string[] = []
    conn.onEvent(event => { if (event.seq) order.push(`event ${event.seq}`) })
    conn.onResync(() => order.push('resync'))
    push(gateway.last, delta('shown', 3))
    push(gateway.last, delta('shown', 4))
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([1])
    expect(gateway.last.calls('session.events.since')[0]?.params).toEqual({ session_id: 'shown', last_seen: 1 })
    replyReplay('shown', { events: [delta('shown', 2), delta('shown', 3)], latest_seq: 3, truncated: false, epoch: 'epoch-1' })
    await settle()
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([1, 2, 3, 4])
    expect(order).toEqual(['event 2', 'event 3', 'event 4', 'resync'])
    expect(resyncs).toEqual([['shown']])
  })

  it('emits a replay gap after the session authority restarts with a new epoch, then resyncs', async () => {
    gateway.handle('session.events.since', () => ({
      events: [], epoch: 'session-2', replay_epoch: 'session-2', latest_seq: 0,
      snapshot_required: true, truncated: true
    }))
    await open()
    push(gateway.last, { ...delta('shown', 7), replay_epoch: 'session-1' })
    // Canonical session epochs are independent of the gateway's process epoch.
    const order: string[] = []
    conn.onEvent(event => { if (event.type === 'session.replay_gap') order.push('gap') })
    conn.onResync(() => order.push('resync'))
    await reconnect()
    expect(gateway.last.calls('session.events.since')[0]?.params).toEqual({
      session_id: 'shown', last_seen: 7, replay_epoch: 'session-1'
    })
    expect(events.filter(event => event.type === 'session.replay_gap')).toMatchObject([
      { session_id: 'shown', payload: { replay_epoch: 'session-2' } }
    ])
    expect(order).toEqual(['gap', 'resync'])
    expect(resyncs).toEqual([['shown']])
  })

  it('resyncs after a restart changes the legacy process epoch, with no replayable history', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 7))
    gateway.ready = { heartbeat: true, replay_epoch: 'epoch-2' }
    await reconnect()
    expect(resyncs).toEqual([['shown']])
    push(gateway.last, delta('shown', 1))
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([7, 1])
  })

  it('skips a truncated ring and resyncs from the authoritative transcript', async () => {
    gateway.handle('session.events.since', () => ({
      events: [delta('shown', 9)], latest_seq: 9, truncated: true, epoch: 'epoch-1'
    }))
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([1])
    expect(resyncs).toEqual([['shown']])
  })

  it('resyncs when the orphan grace expires and frees the ring (empty and truncated)', async () => {
    // Script tui_gateway/session_lifecycle.py's orphan reap and event_replay.py's
    // forget_session at the pin: the ring is freed, but its high watermark survives.
    let ring = [delta('shown', 1), delta('shown', 2)]
    gateway.handle('session.events.since', () => ({
      events: ring.filter(event => (event.seq ?? 0) > 1),
      latest_seq: 2, truncated: ring.length === 0, epoch: 'epoch-1'
    }))
    await open()
    push(gateway.last, ring[0]!)
    gateway.last.serverClose(4404) // Retry at the cap (15 s).
    setTimeout(() => { ring = [] }, 20_000)
    gateway.behaviour = 'manual'
    await vi.advanceTimersByTimeAsync(21_000)
    expect(conn.state.kind).toBe('connecting')
    gateway.last.accept()
    await settle()
    expect(ring).toEqual([])
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([1])
    expect(resyncs).toEqual([['shown']])
  })

  it('waits for every shown session, without waiting for hidden sessions', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    conn.setShownSessions(['shown', 'other', 'no-cursor'])
    await open()
    for (const id of ['shown', 'other', 'hidden']) push(gateway.last, delta(id, 1))
    await reconnect()
    replyReplay('shown', { events: [] })
    await settle()
    expect(resyncs).toEqual([])
    replyReplay('other', { events: [] })
    await settle()
    expect(resyncs).toEqual([['shown', 'other', 'no-cursor']])
    replyReplay('hidden', { events: [] })
    await settle()
    expect(resyncs).toHaveLength(1)
  })

  it('snapshots and deduplicates shown ids, omits hidden ids, and accepts replacement runtime ids', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    const ids = ['shown', 'shown', 'hidden']
    conn.setShownSessions(ids)
    ids.push('mutated')
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    conn.setShownSessions(['shown', 'newly-shown'])
    replyReplay('shown', { events: [] })
    await settle()
    expect(resyncs).toEqual([['shown']])
    // A store adopts the runtime id returned by session.resume.
    conn.setShownSessions(['runtime-2'])
    await reconnect()
    expect(resyncs).toEqual([['shown'], ['runtime-2']])
  })

  it('abandons a lost socket’s barrier; only the replacement may notify', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    const old = gateway.last
    await reconnect()
    replyReplay('shown', { events: [] }, old)
    await settle()
    expect(resyncs).toEqual([])
    replyReplay('shown', { events: [] })
    await settle()
    expect(resyncs).toEqual([['shown']])
  })

  it('settles a bounded replay timeout before resyncing', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(resyncs).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(resyncs).toEqual([['shown']])
  })

  it('does not emit a pending resync after stop', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    conn.stop()
    await settle()
    expect(resyncs).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('supports unsubscribe and isolates throwing and mutating observers', async () => {
    const removed = vi.fn()
    conn.onResync(removed)()
    conn.onResync(ids => { ids.push('mutation'); throw new Error('observer failed') })
    const last = vi.fn()
    conn.onResync(last)
    await open()
    await reconnect()
    expect(removed).not.toHaveBeenCalled()
    expect(last).toHaveBeenCalledExactlyOnceWith(['shown'])
    expect(resyncs).toEqual([['shown']])
  })
})

describe('reconnect resync over client.hello (a canonical gateway at v1.0.0)', () => {
  // tui_gateway/ws.py at the pin: a socket with session authority advertises the folded handshake.
  const FOLD_READY = {
    heartbeat: true, change_events: true, replay_epoch: 'epoch-1', resumed_handshake: true, session_authority: true
  }
  const withWatermarks = (params: Record<string, unknown>) =>
    Object.keys((params.watermarks ?? {}) as Record<string, number>).length > 0

  function replyHello(result: unknown, socket = gateway.last) {
    const call = socket.calls('client.hello').find(frame => withWatermarks(frame.params ?? {}))
    if (!call) throw new Error('no client.hello carrying watermarks')
    socket.push({ jsonrpc: '2.0', id: call.id, result })
  }

  beforeEach(() => {
    gateway.ready = FOLD_READY
  })

  it('opens every socket with client.hello instead of the capabilities probe', async () => {
    gateway.handle('client.hello', () => ({ capabilities_result: {} }))
    await open()
    expect(gateway.last.sent.filter(frame => frame.method !== 'gateway.ping').map(frame => frame.method))
      .toEqual(['client.hello'])
    // The first socket knows no epoch yet: the hello goes out before the ready frame is dispatched.
    expect(gateway.last.calls('client.hello')[0]?.params).toEqual({
      capabilities: { server_requests: true }, watermarks: {}
    })
  })

  it('folds the replay into one round trip; nothing is lost or repeated, then it resyncs', async () => {
    gateway.handle('client.hello', params => withWatermarks(params) ? NO_ANSWER : { capabilities_result: {} })
    gateway.handle('session.events.since', () => { throw new Error('the fold replaces the per-session replay') })
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    expect(gateway.last.calls('client.hello')[0]?.params).toEqual({
      capabilities: { server_requests: true }, watermarks: { shown: 1 }, replay_epoch: 'epoch-1'
    })
    expect(gateway.last.calls('session.events.since')).toEqual([])
    const order: string[] = []
    conn.onEvent(event => { if (event.seq) order.push(`event ${event.seq}`) })
    conn.onResync(() => order.push('resync'))
    // Live frames that race the answer are parked behind it.
    push(gateway.last, delta('shown', 3))
    push(gateway.last, delta('shown', 4))
    await settle()
    expect(resyncs).toEqual([])
    replyHello({
      capabilities_result: {},
      per_session_replay: [{
        session_id: 'shown', events: [delta('shown', 2), delta('shown', 3)], latest_seq: 3, last_sequence: 3,
        epoch: 'epoch-1', replay_epoch: 'epoch-1', truncated: false, snapshot_required: false, count: 2
      }]
    })
    await settle()
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([1, 2, 3, 4])
    expect(order).toEqual(['event 2', 'event 3', 'event 4', 'resync'])
    expect(resyncs).toEqual([['shown']])
    expect(gateway.sockets).toHaveLength(2)
  })

  it('falls back to the per-session replay on the same socket when the host answers -32601', async () => {
    // No client.hello handler: the fake answers -32601, as a host that does not know the method.
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    await settle()
    expect(gateway.sockets).toHaveLength(2)
    expect(gateway.last.calls().map(frame => frame.method)).toEqual([
      'client.hello', 'session.events.since', 'client.capabilities'
    ])
    expect(gateway.last.calls('session.events.since')[0]?.params).toEqual({ session_id: 'shown', last_seen: 1 })
    push(gateway.last, delta('shown', 3))
    expect(resyncs).toEqual([])
    replyReplay('shown', { events: [delta('shown', 2), delta('shown', 3)], latest_seq: 3, truncated: false, epoch: 'epoch-1' })
    await settle()
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([1, 2, 3])
    expect(resyncs).toEqual([['shown']])
  })

  it('fans out per session when the host stops advertising the fold', async () => {
    gateway.handle('client.hello', () => ({ capabilities_result: {} }))
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    // Restarted on the legacy backend, whose sockets have no session authority.
    gateway.ready = { heartbeat: true, replay_epoch: 'epoch-1', resumed_handshake: false }
    await reconnect()
    expect(gateway.last.calls('client.hello')).toEqual([])
    replyReplay('shown', { events: [delta('shown', 2)], latest_seq: 2, truncated: false, epoch: 'epoch-1' })
    await settle()
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([1, 2])
    expect(resyncs).toEqual([['shown']])
  })

  it('abandons a fold lost with its socket; only the replacement may notify', async () => {
    gateway.handle('client.hello', params => withWatermarks(params) ? NO_ANSWER : { capabilities_result: {} })
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    const old = gateway.last
    await reconnect()
    replyHello({ capabilities_result: {}, per_session_replay: [] }, old)
    await settle()
    expect(resyncs).toEqual([])
    replyHello({ capabilities_result: {}, per_session_replay: [] })
    await settle()
    expect(resyncs).toEqual([['shown']])
  })
})

describe('wake', () => {
  it('probes a live socket without redialling, and resyncs on each wake', async () => {
    await open()
    conn.wake()
    await settle()
    expect(gateway.sockets).toHaveLength(1)
    expect(gateway.last.sent.filter(frame => frame.method === 'gateway.ping')).toHaveLength(1)
    expect(resyncs).toEqual([['shown']])
    conn.wake()
    await settle()
    expect(resyncs).toEqual([['shown'], ['shown']])
  })

  it('coalesces concurrent wake probes', async () => {
    await open()
    conn.wake()
    conn.wake()
    conn.wake()
    await settle()
    expect(gateway.last.sent.filter(frame => frame.method === 'gateway.ping')).toHaveLength(1)
    expect(resyncs).toEqual([['shown']])
  })

  it('replaces a zombie at the 2 s deadline, then waits for replacement replay', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    const zombie = gateway.last
    const states: ConnectionState['kind'][] = []
    conn.onState(state => states.push(state.kind))
    gateway.answerPings = false
    conn.wake()
    await vi.advanceTimersByTimeAsync(WAKE_PROBE_TIMEOUT_MS - 1)
    expect(gateway.sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(zombie.closedByClient).toBeDefined()
    expect(gateway.sockets).toHaveLength(2)
    expect(states).toEqual(['open', 'connecting', 'open'])
    expect(resyncs).toEqual([])
    replyReplay('shown', { events: [delta('shown', 2)] })
    await settle()
    expect(resyncs).toEqual([['shown']])
    expect(events.filter(event => event.seq).map(event => event.seq)).toEqual([1, 2])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(gateway.sockets).toHaveLength(2)
  })

  it('keeps a responsive socket and resyncs when the probe receives an RPC error', async () => {
    await open()
    gateway.answerPings = false
    conn.wake()
    const ping = gateway.last.sent.find(frame => frame.method === 'gateway.ping')
    gateway.last.push({ jsonrpc: '2.0', id: ping?.id, error: { code: -32603, message: 'failed' } })
    await settle()
    expect(gateway.sockets).toHaveLength(1)
    expect(resyncs).toEqual([['shown']])
  })

  it('shares a reconnect’s pending resync when woken during replay', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    conn.wake()
    await settle()
    expect(resyncs).toEqual([])
    replyReplay('shown', { events: [] })
    await settle()
    expect(resyncs).toEqual([['shown']])
  })

  it('does not duplicate resync when replay finishes before the concurrent wake probe', async () => {
    gateway.handle('session.events.since', () => NO_ANSWER)
    await open()
    push(gateway.last, delta('shown', 1))
    await reconnect()
    gateway.answerPings = false
    conn.wake()
    replyReplay('shown', { events: [] })
    await settle()
    expect(resyncs).toEqual([['shown']])
    const ping = gateway.last.sent.find(frame => frame.method === 'gateway.ping')
    gateway.last.push({ jsonrpc: '2.0', id: ping?.id, result: { pong: true } })
    await settle()
    expect(resyncs).toEqual([['shown']])
  })

  it('skips the retry delay, cancels its timer, and emits a single resync', async () => {
    await open()
    gateway.last.serverClose(4404)
    expect(conn.state.kind).toBe('waiting')
    conn.wake()
    await settle()
    expect(conn.state.kind).toBe('open')
    expect(gateway.sockets).toHaveLength(2)
    expect(resyncs).toEqual([['shown']])
    await vi.advanceTimersByTimeAsync(15_000)
    expect(gateway.sockets).toHaveLength(2)
  })

  it('can skip a delay from a synchronous waiting-state observer', async () => {
    await open()
    conn.onState(state => { if (state.kind === 'waiting') conn.wake() })
    gateway.last.serverClose(1006)
    await settle()
    expect(resyncs).toEqual([['shown']])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(gateway.sockets).toHaveLength(2)
    expect(conn.state.kind).toBe('open')
  })

  it('does not start idle, stopped, or sign-in-required connections', async () => {
    conn.wake()
    await settle()
    expect(conn.state.kind).toBe('idle')
    conn.stop()
    conn.wake()
    await settle()
    expect(conn.state.kind).toBe('stopped')
    const signedOutHost = new FakeHostApi()
    signedOutHost.auth = { kind: 'signedOut' }
    const signedOut = new GatewayConnection(signedOutHost, gateway.opener)
    // No credential means mint cannot start a connection.
    signedOutHost.mints.push(new HermesError({ kind: 'signInFailed' }))
    signedOut.start()
    await settle()
    expect(signedOut.state.kind).toBe('signInRequired')
    signedOut.wake()
    await settle()
    expect(gateway.sockets).toHaveLength(0)
    expect(signedOutHost.calls).toEqual(['mintTicket'])
    signedOut.stop()
  })

  it('leaves a connecting dial alone', async () => {
    gateway.behaviour = 'manual'
    conn.start()
    await settle()
    conn.wake()
    await settle()
    expect(gateway.sockets).toHaveLength(1)
    gateway.last.accept()
    await settle()
    expect(resyncs).toEqual([])
  })

  it('cancels a stopped connection’s probe and never redials or notifies', async () => {
    await open()
    gateway.answerPings = false
    conn.wake()
    conn.stop()
    await vi.advanceTimersByTimeAsync(WAKE_PROBE_TIMEOUT_MS)
    expect(gateway.sockets).toHaveLength(1)
    expect(resyncs).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ignores a probe that loses its socket, so it cannot replace a newer dial', async () => {
    await open()
    gateway.answerPings = false
    conn.wake()
    await reconnect()
    gateway.answerPings = true
    await vi.advanceTimersByTimeAsync(WAKE_PROBE_TIMEOUT_MS)
    expect(gateway.sockets).toHaveLength(2)
    expect(resyncs).toEqual([['shown']])
  })
})
