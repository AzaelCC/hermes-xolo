// Spike #22, item 1 and 4 (offline half): drive Hermes' unchanged JsonRpcGatewayClient through
// stream -> drop -> reconnect -> replay with a fake socket that needs no DOM, no EventTarget and no
// Node API, so the same code runs in Node, on the Hermes JS engine (React Native) and in Electron.
import { JsonRpcGatewayClient } from '../src/json-rpc-gateway'

type Listener = (event: { data?: unknown; code?: number; reason?: string }) => void

class PortableFakeSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readyState = 0
  readonly sent: string[] = []
  private readonly listeners = new Map<string, Set<Listener>>()

  constructor(readonly url: string) {}

  addEventListener(type: string, fn: Listener): void {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(fn)
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit('close', { code, reason })
  }

  // Test drivers
  emit(type: string, event: { data?: unknown; code?: number; reason?: string } = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event)
  }

  open(): void {
    this.readyState = 1
    this.emit('open')
  }

  frame(obj: unknown): void {
    this.emit('message', { data: JSON.stringify(obj) })
  }

  lastRequest(method: string): { id: string; params: Record<string, unknown> } | undefined {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      const parsed = JSON.parse(this.sent[i] ?? '{}') as { id?: string; method?: string; params?: Record<string, unknown> }
      if (parsed.method === method && parsed.id !== undefined) return { id: parsed.id, params: parsed.params ?? {} }
    }
    return undefined
  }
}

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))

async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return
    await tick()
  }
  throw new Error(`timed out waiting for ${what}`)
}

const delta = (seq: number, text: string) => ({
  jsonrpc: '2.0',
  method: 'event',
  params: { type: 'message.delta', session_id: 's1', seq, payload: { text } }
})

export interface ScenarioResult {
  ok: boolean
  text: string
  expected: string
  log: string[]
}

/** Stream "Hello, world. How are you?" in 9 deltas, drop after 5, replay 6–8 while 9 and a duplicate 7 arrive live. */
export async function runReplayScenario(): Promise<ScenarioResult> {
  const log: string[] = []
  const pieces = ['Hel', 'lo', ', ', 'wor', 'ld', '. ', 'How', ' are', ' you?']
  const expected = pieces.join('')
  const sockets: PortableFakeSocket[] = []

  // The client reads WebSocket.OPEN from the global; React Native and Electron define it, a bare engine may not.
  const g = globalThis as { WebSocket?: unknown }
  if (g.WebSocket === undefined) {
    g.WebSocket = PortableFakeSocket
    log.push('installed PortableFakeSocket as global WebSocket (bare engine)')
  }

  const client = new JsonRpcGatewayClient({
    socketFactory: url => {
      const socket = new PortableFakeSocket(url)
      sockets.push(socket)
      return socket as unknown as WebSocket
    },
    heartbeatIntervalMs: 0,
    heartbeatDeadlineMs: 0,
    connectTimeoutMs: 1000
  })

  let text = ''
  client.on('message.delta', event => {
    text += (event.payload as { text?: string } | undefined)?.text ?? ''
  })

  const first = client.connect('ws://host.invalid/api/ws')
  sockets[0]?.open()
  await first
  for (let i = 0; i < 5; i++) sockets[0]?.frame(delta(i + 1, pieces[i] ?? ''))
  log.push(`before drop: ${JSON.stringify(text)}`)

  client.invalidate('network dropped')
  log.push(`state after drop: ${client.connectionState}`)

  const second = client.connect('ws://host.invalid/api/ws')
  const sock = sockets[1]
  if (!sock) throw new Error('no second socket')
  sock.open()
  await second
  await until('session.events.since', () => sock.lastRequest('session.events.since') !== undefined)
  const req = sock.lastRequest('session.events.since')
  if (!req) throw new Error('no replay request')
  log.push(`replay request: ${JSON.stringify(req.params)}`)

  // Live frames racing the replay answer: a new one (9) and one the replay also carries (7).
  sock.frame(delta(9, pieces[8] ?? ''))
  sock.frame(delta(7, pieces[6] ?? ''))
  sock.frame({
    jsonrpc: '2.0',
    id: req.id,
    result: {
      events: [6, 7, 8].map(seq => ({ ...delta(seq, pieces[seq - 1] ?? '').params })),
      latest_seq: 9,
      truncated: false,
      count: 3
    }
  })
  await until('all text', () => text.length >= expected.length)
  for (let i = 0; i < 5; i++) await tick()
  client.close()

  log.push(`after replay: ${JSON.stringify(text)}`)
  return { ok: text === expected, text, expected, log }
}
