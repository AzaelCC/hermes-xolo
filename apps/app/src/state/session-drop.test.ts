// Design 0005 §13.2, R62: a turn played through the scripted gateway with a drop at each of §4.4's
// points ends with the same items, under the same ids, as the same turn played without a drop. The
// real `GatewayConnection` runs on top of `FakeGateway`, so the vendored replay, the resync and the
// store's repaint all take part.
import { GatewayConnection, type GatewayEvent, type TranscriptMessage } from '@xolo/hermes-client/gateway'
import { FakeGateway, FakeHostApi } from '@xolo/hermes-client/testing'
import type { HostApi } from '@xolo/hermes-client/host'
import { afterEach, expect, it, vi } from 'vitest'
import type { TranscriptItem, TurnItem } from '../transcript/model'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { createConnectionsStore } from './connections'
import { createSessionStore } from './session'

const STORED = 'stored-1'
const RUNTIME = 'run-1'
/** The model's clock. A fixed one keeps two runs' item times comparable. */
const NOW = 1_700_000_000_000
const AT = NOW / 1000

const delta = (text: string, seq: number, offset: number): GatewayEvent => ({
  type: 'message.delta',
  session_id: RUNTIME,
  seq,
  payload: { text, turn_id: 't1', segment: 0, offset }
})

const start: GatewayEvent = {
  type: 'message.start', session_id: RUNTIME, seq: 1, payload: { turn_id: 't1' }
}

const TOOL: GatewayEvent = {
  type: 'tool.start',
  session_id: RUNTIME,
  seq: 4,
  payload: { tool_id: 'call-1', name: 'terminal', context: 'npm test', args: { command: 'npm test' } }
}
const PROGRESS: GatewayEvent = {
  type: 'tool.progress', session_id: RUNTIME, seq: 5, payload: { tool_id: 'call-1', message: 'Compiling', percent: 40 }
}
const TOOL_DONE: GatewayEvent = {
  type: 'tool.complete', session_id: RUNTIME, seq: 6, payload: { tool_id: 'call-1', name: 'terminal' }
}
const REPLY: GatewayEvent = delta('All green.', 7, 0)
const COMPLETE: GatewayEvent = {
  type: 'message.complete', session_id: RUNTIME, seq: 8, payload: { text: 'All green.', status: 'complete' }
}

/** The host's side of one session: the stored rows its `session.resume` returns, and what it missed. */
class ScriptedHost {
  rows: TranscriptMessage[] = []
  /** The delta text the host holds for the running turn, across segments. */
  inflight = ''
  running = false
  lastSequence = 0
  /** Events the client lost with the socket, for the next replay answer. */
  missed: GatewayEvent[] = []
  /** The replay ring is gone: only the stored rows can recover the turn (a drop past the grace). */
  truncated = false
  resumes = 0
  /** The assistant text not yet stored as a row (the part since the last tool row). */
  #segment = ''

  submit(text: string): void {
    this.rows.push({ role: 'user', text, row_id: 1, timestamp: AT })
  }

  /** What the host does when it emits `event`: store what it stores, then count the sequence. */
  record(event: GatewayEvent): void {
    switch (event.type) {
      case 'message.start':
        this.running = true
        break
      case 'message.delta': {
        const text = (event.payload as { text?: string } | undefined)?.text ?? ''
        this.inflight += text
        this.#segment += text
        break
      }
      case 'tool.start':
        if (this.#segment !== '') {
          this.rows.push({ role: 'assistant', text: this.#segment })
          this.#segment = ''
        }
        break
      case 'tool.complete': {
        const payload = event.payload as { tool_id?: string; name?: string } | undefined
        this.rows.push({ role: 'tool', tool_call_id: payload?.tool_id, name: payload?.name })
        break
      }
      case 'message.complete': {
        const text = (event.payload as { text?: string } | undefined)?.text ?? ''
        this.rows.push({ role: 'assistant', text })
        this.running = false
        this.inflight = ''
        this.#segment = ''
        break
      }
      default:
        break
    }
    this.lastSequence = Math.max(this.lastSequence, event.seq ?? 0)
  }

  resume(): unknown {
    this.resumes += 1
    const answer: Record<string, unknown> = {
      session_id: RUNTIME,
      stored_session_id: STORED,
      messages: this.rows.map(row => ({ ...row })),
      running: this.running,
      last_sequence: this.lastSequence,
      prompts: [],
      info: { title: 'Build' }
    }
    if (this.running) answer.inflight = { assistant: this.inflight }
    return answer
  }

  replay(): unknown {
    if (this.truncated) {
      return { events: [], latest_seq: this.lastSequence, truncated: true, epoch: 'epoch-1' }
    }
    return { events: this.missed.splice(0), latest_seq: this.lastSequence, truncated: false, epoch: 'epoch-1' }
  }
}

interface Harness {
  fake: FakeGateway
  host: ScriptedHost
  session: ReturnType<typeof createSessionStore>
  connections: ReturnType<typeof createConnectionsStore>
  /** The host emits `event` now. */
  deliver(event: GatewayEvent): void
  /** The host emits `event` while the client is away: the client gets it in the replay. */
  lose(event: GatewayEvent): void
  /** The socket drops; the client reconnects, replays and resyncs. */
  reconnect(): Promise<void>
  /** A wake asks the store to resume once more: the final snapshot normalises both runs. */
  resync(): Promise<void>
  items(): readonly TranscriptItem[]
  stop(): void
}

function setup(): Harness {
  vi.useFakeTimers()
  const app = fakeAppApi()
  const fake = new FakeGateway()
  const host = new ScriptedHost()
  const connections = createConnectionsStore(
    app.api,
    (_host: HostApi) => new GatewayConnection(new FakeHostApi(), fake.opener, { random: () => 0 })
  )
  const session = createSessionStore(connections, { randomId: () => 'sub-1', now: () => NOW })
  const stops = [connections.start(), session.start()]

  fake.handle('prompt.submit', params => {
    host.submit(String(params.text))
    return { admission_id: 'a1' }
  })
  fake.handle('session.resume', () => host.resume())
  fake.handle('session.events.since', () => host.replay())

  const wait = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 50 && !condition(); attempt++) {
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(condition()).toBe(true)
  }

  const harness: Harness = {
    fake,
    host,
    session,
    connections,
    deliver(event: GatewayEvent) {
      host.record(event)
      fake.last.push({ jsonrpc: '2.0', method: 'event', params: { ...event } })
    },
    lose(event: GatewayEvent) {
      host.record(event)
      host.missed.push(event)
    },
    async reconnect() {
      const resumes = host.resumes
      const sockets = fake.sockets.length
      fake.last.serverClose(1006)
      await wait(() => host.resumes > resumes)
      // A new socket, whose replay the client asked for before the store resumed.
      expect(fake.sockets).toHaveLength(sockets + 1)
      expect(fake.last.calls('session.events.since')).toHaveLength(1)
    },
    async resync() {
      const resumes = host.resumes
      connections.current(testHost.id)?.wake()
      await wait(() => host.resumes > resumes)
      expect(fake.last.sent.filter(frame => frame.method === 'gateway.ping')).toHaveLength(1)
    },
    items() {
      return session.getState().transcript.items
    },
    stop() {
      for (const stop of stops.reverse()) stop()
      vi.useRealTimers()
    }
  }

  session.open(testHost.id, STORED)
  return harness
}

/** The items as plain JSON, so a comparison includes every id. */
const json = (items: readonly TranscriptItem[]): unknown => JSON.parse(JSON.stringify(items))

/** The items without a turn's end time (see the past-the-grace drop test). */
const withoutEndTime = (items: readonly TranscriptItem[]): TranscriptItem[] =>
  items.map(item => {
    if (item.kind !== 'turn') return item
    const copy: TurnItem = { ...item }
    delete copy.endedAt
    return copy
  })

const replyOf = (turn: TurnItem): string =>
  turn.parts.flatMap(part => part.kind === 'text' ? [part.text] : []).join('')

const onlyTurn = (items: readonly TranscriptItem[]): TurnItem => {
  const turn = items.find((item): item is TurnItem => item.kind === 'turn')
  if (!turn) throw new Error('no turn in the transcript')
  return turn
}

/** Opens the session, sends one prompt, and returns once the load and the admission settled. */
async function started(harness: Harness): Promise<void> {
  const { host, session } = harness
  for (let attempt = 0; attempt < 50 && session.getState().status !== 'ready'; attempt++) {
    await vi.advanceTimersByTimeAsync(0)
  }
  expect(session.getState().status).toBe('ready')
  await session.send('Run the tests.')
  expect(host.rows).toHaveLength(1)
}

/** Plays the rest of the plain tool turn, delivering each event live. */
function finishTurn(harness: Harness, rest: { deltas?: boolean; toolStart?: boolean; toolDone?: boolean }): void {
  const { deliver } = harness
  if (rest.deltas === true) {
    deliver(delta('Checking the build. ', 2, 0))
    deliver(delta('Almost there. ', 3, 23))
  }
  if (rest.toolStart === true) {
    deliver(TOOL)
    deliver(PROGRESS)
  }
  if (rest.toolDone === true) deliver(TOOL_DONE)
  deliver(REPLY)
  deliver(COMPLETE)
}

afterEach(() => vi.useRealTimers())

it('R62: a drop mid-reply loses and doubles no text', async () => {
  const harness = setup()
  await started(harness)
  harness.deliver(start)
  harness.deliver(delta('Checking the build. ', 2, 0))
  // The socket drops with the reply half written; the rest arrived while it was down.
  harness.lose(delta('Almost there. ', 3, 23))
  await harness.reconnect()

  // The replay carried the lost delta once, and the snapshot kept the turn running.
  const mid = harness.items()
  expect(mid.map(item => item.id)).toEqual(['u:local:0', 'u:local:0/turn/0'])
  expect(onlyTurn(mid).parts.map(part => part.id)).toEqual(['u:local:0/turn/0/text/0'])
  expect(replyOf(onlyTurn(mid))).toBe('Checking the build. Almost there. ')
  expect(onlyTurn(mid).state).toBe('running')

  finishTurn(harness, { toolStart: true, toolDone: true })
  await harness.resync()
  const dropped = harness.items()
  harness.stop()

  const clean = setup()
  await started(clean)
  clean.deliver(start)
  finishTurn(clean, { deltas: true, toolStart: true, toolDone: true })
  await clean.resync()
  const withoutDrop = clean.items()
  clean.stop()

  expect(onlyTurn(dropped).state).toBe('complete')
  expect(json(dropped)).toEqual(json(withoutDrop))
})

it('R62: a drop between tool.start and tool.complete settles the call from the snapshot', async () => {
  const harness = setup()
  await started(harness)
  harness.deliver(start)
  harness.deliver(delta('Checking the build. ', 2, 0))
  harness.deliver(delta('Almost there. ', 3, 23))
  harness.deliver(TOOL)
  harness.lose(PROGRESS)
  await harness.reconnect()

  const mid = harness.items()
  expect(mid.map(item => item.id)).toEqual(['u:local:0', 'u:local:0/turn/0'])
  expect(onlyTurn(mid).parts.map(part => part.id)).toEqual(['u:local:0/turn/0/text/0', 'tool:call-1'])
  expect(onlyTurn(mid).parts.at(-1)).toMatchObject({
    kind: 'tool', name: 'terminal', state: 'running', progress: { message: 'Compiling', percent: 40 }
  })

  finishTurn(harness, { toolDone: true })
  await harness.resync()
  const dropped = harness.items()
  harness.stop()

  const clean = setup()
  await started(clean)
  clean.deliver(start)
  finishTurn(clean, { deltas: true, toolStart: true, toolDone: true })
  await clean.resync()
  const withoutDrop = clean.items()
  clean.stop()

  expect(onlyTurn(dropped).parts.at(-2)).toMatchObject({ kind: 'tool', id: 'tool:call-1', state: 'done' })
  expect(json(dropped)).toEqual(json(withoutDrop))
})

it('R62: a drop during a delegation keeps each task and its place', async () => {
  const delegate: GatewayEvent = {
    type: 'tool.start',
    session_id: RUNTIME,
    seq: 3,
    payload: { tool_id: 'sub-1', name: 'delegate_task', context: '2 tasks' }
  }
  const subagentStart: GatewayEvent = {
    type: 'subagent.start',
    session_id: RUNTIME,
    seq: 4,
    payload: { subagent_id: 'child-1', goal: 'Chart the timings', task_index: 0, task_count: 2 }
  }
  const subagentProgress: GatewayEvent = {
    type: 'subagent.progress',
    session_id: RUNTIME,
    seq: 5,
    payload: { subagent_id: 'child-1', status: 'running', tool_preview: 'Reading timings.csv' }
  }
  const subagentDone: GatewayEvent = {
    type: 'subagent.complete',
    session_id: RUNTIME,
    seq: 6,
    payload: { subagent_id: 'child-1', status: 'completed', summary: 'The chart is ready.', duration_seconds: 4 }
  }
  const delegateDone: GatewayEvent = {
    type: 'tool.complete',
    session_id: RUNTIME,
    seq: 7,
    payload: { tool_id: 'sub-1', name: 'delegate_task' }
  }
  const reply: GatewayEvent = delta('Delegated.', 8, 0)
  const complete: GatewayEvent = {
    type: 'message.complete', session_id: RUNTIME, seq: 9, payload: { text: 'Delegated.', status: 'complete' }
  }

  const play = (harness: Harness, drop: boolean) => {
    harness.deliver(start)
    harness.deliver(delta('Asking the child. ', 2, 0))
    harness.deliver(delegate)
    if (drop) {
      harness.lose(subagentStart)
      harness.lose(subagentProgress)
    } else {
      harness.deliver(subagentStart)
      harness.deliver(subagentProgress)
    }
  }

  const harness = setup()
  await started(harness)
  play(harness, true)
  await harness.reconnect()

  const mid = onlyTurn(harness.items())
  expect(mid.parts.map(part => part.id)).toEqual(['u:local:0/turn/0/text/0', 'tool:sub-1'])
  expect(mid.parts.at(-1)).toMatchObject({
    kind: 'tool',
    tasks: [{ key: 'child-1', goal: 'Chart the timings', status: 'running', now: 'Reading timings.csv' }]
  })
  harness.deliver(subagentDone)
  harness.deliver(delegateDone)
  harness.deliver(reply)
  harness.deliver(complete)
  await harness.resync()
  const dropped = harness.items()
  harness.stop()

  const clean = setup()
  await started(clean)
  play(clean, false)
  clean.deliver(subagentDone)
  clean.deliver(delegateDone)
  clean.deliver(reply)
  clean.deliver(complete)
  await clean.resync()
  const withoutDrop = clean.items()
  clean.stop()

  expect(onlyTurn(dropped).parts.at(-2)).toMatchObject({
    kind: 'tool',
    id: 'tool:sub-1',
    state: 'done',
    tasks: [{ key: 'child-1', status: 'completed', summary: 'The chart is ready.', durationS: 4 }]
  })
  expect(json(dropped)).toEqual(json(withoutDrop))
})

it('R62: a drop past the host’s grace rebuilds the turn from the stored rows', async () => {
  const harness = setup()
  await started(harness)
  harness.deliver(start)
  harness.deliver(delta('Checking the build. ', 2, 0))
  harness.deliver(delta('Almost there. ', 3, 23))
  harness.deliver(TOOL)
  // The socket stays down for the rest of the turn and the replay ring is gone: only the stored
  // rows can bring the reply back.
  harness.lose(PROGRESS)
  harness.lose(TOOL_DONE)
  harness.lose(REPLY)
  harness.lose(COMPLETE)
  harness.host.truncated = true
  await harness.reconnect()

  const dropped = harness.items()
  expect(harness.host.missed).toHaveLength(4)
  expect(dropped.map(item => item.id)).toEqual(['u:local:0', 'u:local:0/turn/0'])
  const rebuilt = onlyTurn(dropped)
  expect(rebuilt).toMatchObject({ id: 'u:local:0/turn/0', turnId: 't1', state: 'complete' })
  expect(rebuilt.parts.map(part => part.id)).toEqual([
    'u:local:0/turn/0/text/0', 'tool:call-1', 'u:local:0/turn/0/text/1'
  ])
  expect(replyOf(rebuilt)).toBe('Checking the build. Almost there. All green.')
  expect(rebuilt.parts[1]).toMatchObject({ kind: 'tool', id: 'tool:call-1', state: 'done' })
  harness.stop()

  const clean = setup()
  await started(clean)
  clean.deliver(start)
  finishTurn(clean, { deltas: true, toolStart: true, toolDone: true })
  await clean.resync()
  const withoutDrop = clean.items()
  clean.stop()

  // A turn this client never saw finish has no end time: §4.4 rule 2 copies a turn's timings only
  // from one already drawn, and the snapshot carries none. Every other field, ids included, is equal.
  expect(onlyTurn(dropped).endedAt).toBeUndefined()
  expect(onlyTurn(withoutDrop).endedAt).toBe(NOW)
  expect(json(withoutEndTime(dropped))).toEqual(json(withoutEndTime(withoutDrop)))
})

