import { HermesError, type GatewayEvent } from '@xolo/hermes-client/gateway'
import { expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform, type FakeGateway } from '../testing/fake-gateway'
import { createConnectionsStore } from './connections'
import { DECLINED_NOTICE } from './prompts'
import {
  createSessionStore, LOAD_FAILED_NOTICE, NOT_CONNECTED_REASON, RUNNING_REASON,
  STALE_TARGET_MESSAGE
} from './session'
import type { TurnItem } from '../transcript/model'

const STORED = 'stored-1'

function snapshot(
  runtimeId: string,
  messages: Array<{ role: string; text?: string; content?: unknown; row_id?: number }>,
  extra = {}
) {
  return {
    session_id: runtimeId,
    stored_session_id: STORED,
    messages,
    running: false,
    last_sequence: 0,
    prompts: [],
    info: { title: 'Counting', desktop_protocol: 'hermes-gateway-v1' },
    ...extra
  }
}

function setup() {
  const fake = fakeAppApi()
  const platform = fakePlatform()
  const connections = createConnectionsStore(fake.api, platform.platform.buildGateway)
  const session = createSessionStore(connections, { randomId: platform.platform.randomId })
  const stops = [connections.start(), session.start()]
  return { ...fake, platform, connections, session, stop: () => { for (const stop of stops.reverse()) stop() } }
}

const delta = (sessionId: string, text: string, offset?: number, seq?: number): GatewayEvent =>
  ({ type: 'message.delta', session_id: sessionId, seq, payload: { text, turn_id: 't1', segment: 0, offset } })

/** A turn's reply as the plain-text screen draws it: its text parts, joined. */
const replyOf = (turn: TurnItem): string =>
  turn.parts.flatMap(part => part.kind === 'text' ? [part.text] : []).join('')

/** What the transcript shows, as `role: text [status]` lines and notices. */
function lines(state: ReturnType<ReturnType<typeof setup>['session']['getState']>): string[] {
  return state.transcript.items.flatMap(item => {
    switch (item.kind) {
      case 'notice':
        return [`! ${item.text}`]
      case 'user':
        return [`user: ${item.text}${item.status ? ` [${item.status}]` : ''}`]
      case 'turn':
        return [`assistant: ${replyOf(item)}${item.state === 'running' ? ' [streaming]' : ''}`]
      default:
        return []
    }
  })
}

async function opened(gateway: FakeGateway, answer: () => unknown) {
  gateway.answer('session.resume', answer)
  gateway.open()
  await vi.waitFor(() => expect(gateway.gateway.setShownSessions).toHaveBeenCalled())
}

it('loads the session once connected, adopts its runtime id and paints the transcript', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  expect(session.getState()).toMatchObject({ status: 'loading', sessionId: STORED })
  expect(fake.request).not.toHaveBeenCalled()

  await opened(fake, () => snapshot('run-1', [
    { role: 'user', text: 'Count to three.' },
    { role: 'assistant', text: 'One, two, three.' },
    { role: 'tool', text: 'ignored' },
    { role: 'assistant', text: '' }
  ]))

  expect(fake.request).toHaveBeenCalledExactlyOnceWith('session.resume', { session_id: STORED })
  expect(fake.gateway.setShownSessions).toHaveBeenLastCalledWith(['run-1'])
  expect(session.getState()).toMatchObject({ status: 'ready', title: 'Counting', running: false })
  expect(lines(session.getState())).toEqual(['user: Count to three.', 'assistant: One, two, three.'])
})

it('streams a reply, drops chunks sent again and takes the completed text', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', []))

  fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't1' } })
  fake.emit(delta('run-1', 'Hello', 0))
  fake.emit(delta('other-session', 'not ours', 0))
  fake.emit(delta('run-1', 'Hello', 0))
  fake.emit(delta('run-1', 'lo, wor', 3))
  expect(lines(session.getState())).toEqual(['assistant: Hello, wor [streaming]'])
  expect(session.getState().running).toBe(true)

  fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'Hello, world.', status: 'complete' } })
  expect(lines(session.getState())).toEqual(['assistant: Hello, world.'])
  expect(session.getState().running).toBe(false)

  // A failed turn says so in the model; an error outside a turn is the session's own notice.
  fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't2' } })
  fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: '', status: 'error', error: 'boom' } })
  expect(session.getState().transcript.items.at(-1)).toMatchObject({
    kind: 'turn', state: 'failed', error: { message: 'boom' }
  })
  fake.emit({ type: 'error', session_id: 'run-1', payload: { message: 'the host said so' } })
  expect(lines(session.getState()).at(-1)).toBe('! the host said so')
})

it('repaints from session.resume on a resync and adopts the new runtime id', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', [{ role: 'user', text: 'Count.' }], { running: true }))
  fake.emit(delta('run-1', 'One, ', 0))

  // A resync for sessions this screen does not show is not ours.
  fake.resync(['someone-else'])
  expect(fake.request).toHaveBeenCalledOnce()

  fake.answer('session.resume', () => snapshot('run-2', [
    { role: 'user', text: 'Count.' },
    { role: 'assistant', text: 'One, two.' }
  ]))
  fake.resync(['run-1'])
  await vi.waitFor(() => expect(fake.gateway.setShownSessions).toHaveBeenLastCalledWith(['run-2']))

  expect(fake.request).toHaveBeenLastCalledWith('session.resume', { session_id: STORED })
  expect(lines(session.getState())).toEqual(['user: Count.', 'assistant: One, two.'])
  fake.emit(delta('run-1', 'stale', 5))
  expect(lines(session.getState())).toHaveLength(2)
  fake.emit({ type: 'message.start', session_id: 'run-2', payload: { turn_id: 't2' } })
  fake.emit({ type: 'message.delta', session_id: 'run-2', payload: { text: 'Again.', turn_id: 't2', segment: 0, offset: 0 } })
  expect(lines(session.getState()).at(-1)).toBe('assistant: Again. [streaming]')
})

it('reloads on session.replay_gap', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', []))

  fake.answer('session.resume', () => snapshot('run-1', [{ role: 'assistant', text: 'Recovered.' }]))
  fake.emit({ type: 'session.replay_gap', session_id: 'run-1', payload: {} })
  await vi.waitFor(() => expect(lines(session.getState())).toEqual(['assistant: Recovered.']))
  expect(fake.request).toHaveBeenCalledTimes(2)
})

it('keeps a reply still streaming across a repaint and applies what arrived during the load once', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', [{ role: 'user', text: 'Count.' }], { running: true }))
  fake.emit(delta('run-1', 'One, ', 0, 4))

  const pending = Promise.withResolvers<unknown>()
  fake.answer('session.resume', () => pending.promise)
  fake.resync(['run-1'])
  // Arrive while session.resume is answering: one the snapshot holds, one after it.
  fake.emit(delta('run-1', 'One, two, ', 0, 5))
  fake.emit(delta('run-1', 'three', 10, 6))
  pending.resolve(snapshot('run-1', [{ role: 'user', text: 'Count.' }], { running: true, last_sequence: 5 }))
  await vi.waitFor(() => expect(fake.request).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(lines(session.getState())).toEqual(['user: Count.', 'assistant: One, three [streaming]']))

  fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'One, two, three', status: 'complete' } })
  expect(lines(session.getState())).toEqual(['user: Count.', 'assistant: One, two, three'])
})

it('ignores a reply the snapshot already completed', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', [], { running: true }))
  fake.emit(delta('run-1', 'Partial', 0, 1))

  const pending = Promise.withResolvers<unknown>()
  fake.answer('session.resume', () => pending.promise)
  fake.resync(['run-1'])
  fake.emit({ type: 'message.complete', session_id: 'run-1', seq: 2, payload: { text: 'Partial reply.', status: 'complete' } })
  pending.resolve(snapshot('run-1', [{ role: 'assistant', text: 'Partial reply.' }], { last_sequence: 2 }))

  await vi.waitFor(() => expect(lines(session.getState())).toEqual(['assistant: Partial reply.']))
  expect(session.getState().running).toBe(false)
})

it('declines an approval with a notice in the transcript, from an event or the snapshot', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  fake.answer('approval.respond', () => ({ status: 'resolved' }))
  fake.answer('clarify.respond', () => ({ status: 'resolved' }))
  await opened(fake, () => snapshot('run-1', [], {
    prompts: [{ kind: 'clarify', prompt_id: 'c1', execution_generation: 2, question: 'Which?', choices: [] }]
  }))
  expect(fake.request).toHaveBeenCalledWith('clarify.respond',
    { session_id: 'run-1', execution_generation: 2, prompt_id: 'c1', answer: '' })

  fake.emit({ type: 'approval.request', session_id: 'run-1', payload: { prompt_id: 'p1', execution_generation: 2 } })
  fake.emit({ type: 'approval.request', session_id: 'other', payload: { prompt_id: 'p2', execution_generation: 2 } })
  expect(fake.request).toHaveBeenCalledWith('approval.respond',
    { session_id: 'run-1', execution_generation: 2, prompt_id: 'p1', choice: 'deny' })
  expect(lines(session.getState())).toEqual([`! ${DECLINED_NOTICE.clarify}`, `! ${DECLINED_NOTICE.approval}`])
})

it('builds a new connection after a stop and reloads the open session on it', async () => {
  const { session, platform, connections } = setup()
  session.open(testHost.id, STORED)
  const first = platform.latest()
  await opened(first, () => snapshot('run-1', [{ role: 'user', text: 'Before.' }]))

  connections.suspend()
  connections.resume()
  const second = platform.latest()
  expect(second).not.toBe(first)
  // The first open of a new connection emits no resync: the store loads by itself.
  await opened(second, () => snapshot('run-9', [{ role: 'user', text: 'Before.' }, { role: 'assistant', text: 'After.' }]))

  expect(second.request).toHaveBeenCalledExactlyOnceWith('session.resume', { session_id: STORED })
  expect(second.gateway.setShownSessions).toHaveBeenLastCalledWith(['run-9'])
  expect(lines(session.getState())).toEqual(['user: Before.', 'assistant: After.'])
  first.emit(delta('run-1', 'old socket', 0))
  expect(lines(session.getState())).toHaveLength(2)
})

it('waits for the connection when the first load finds it closed, and loads on the next open', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  // The socket drops while session.resume waits for its answer.
  fake.answer('session.resume', () => {
    fake.drop()
    throw new HermesError({ kind: 'notConnected' })
  })
  fake.open()
  await vi.waitFor(() => expect(fake.request).toHaveBeenCalledOnce())
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(session.getState().status).toBe('loading')

  fake.answer('session.resume', () => snapshot('run-1', []))
  fake.open()
  await vi.waitFor(() => expect(session.getState().status).toBe('ready'))
})

it('reports a failed first load with a retry, and a failed reload as a notice', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  fake.answer('session.resume', () => { throw new Error('refused') })
  fake.open()
  await vi.waitFor(() => expect(session.getState().status).toBe('failed'))

  fake.answer('session.resume', () => snapshot('run-1', []))
  session.reload()
  await vi.waitFor(() => expect(session.getState().status).toBe('ready'))

  fake.answer('session.resume', () => ({ unexpected: true }))
  fake.resync(['run-1'])
  await vi.waitFor(() => expect(lines(session.getState())).toEqual([`! ${LOAD_FAILED_NOTICE}`]))
})

it('submits a prompt to the runtime session and marks it until the host admits it', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', []))
  const admitted = Promise.withResolvers<unknown>()
  fake.answer('prompt.submit', () => admitted.promise)

  const sent = session.send('Count to three.')
  expect(lines(session.getState())).toEqual(['user: Count to three. [sending]'])
  expect(session.getState().transcript.items.at(-1)).toMatchObject({
    kind: 'user', id: 'u:local:0', ordinal: 0, status: 'sending'
  })
  expect(fake.request).toHaveBeenLastCalledWith('prompt.submit',
    { session_id: 'run-1', text: 'Count to three.', submission_id: 'id-1' })
  admitted.resolve({ admission_id: 'a1' })
  expect(await sent).toBe(true)
  expect(lines(session.getState())).toEqual(['user: Count to three.'])

  fake.drop()
  expect(await session.send('Lost.')).toBe(false)
  expect(lines(session.getState()).at(-1)).toBe('user: Lost. [failed]')
})

it('does not let a refused prompt shift the next prompt’s id, nor its turn', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', []))

  // The first prompt is refused; the second one is the only user row the host ever stores.
  fake.drop()
  await session.send('Lost.')
  fake.answer('prompt.submit', () => ({ admission_id: 'a1' }))
  fake.open()
  await session.send('Kept.')
  fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't1' } })
  fake.emit(delta('run-1', 'Working', 0))
  expect(session.getState().transcript.items.map(item => item.id)).toEqual([
    'u:local:0', 'u:local:1', 'u:local:1/turn/0'
  ])

  const pending = Promise.withResolvers<unknown>()
  fake.answer('session.resume', () => pending.promise)
  fake.resync(['run-1'])
  pending.resolve(snapshot('run-1', [{ role: 'user', text: 'Kept.' }], {
    running: true, inflight: { assistant: 'Working' }
  }))
  await vi.waitFor(() => expect(session.getState().transcript.items.map(item => item.id)).toEqual([
    'u:local:1', 'u:local:1/turn/0', 'u:local:0'
  ]))
  // The stored row matched the second prompt by its ordinal and text; its turn kept its id and
  // the turn id only live events carried.
  expect(session.getState().transcript.items[1]).toMatchObject({
    kind: 'turn', id: 'u:local:1/turn/0', turnId: 't1', state: 'running'
  })
  expect(lines(session.getState())).toEqual([
    'user: Kept.', 'assistant: Working [streaming]', 'user: Lost. [failed]'
  ])
})

it('renumbers a prompt sent while an earlier one is still waiting when that one is refused', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', []))
  const refused = Promise.withResolvers<unknown>()
  let calls = 0
  fake.answer('prompt.submit', () => (++calls === 1 ? refused.promise : { admission_id: 'a1' }))

  const first = session.send('Lost.')
  await session.send('Kept.')
  refused.reject(new Error('refused'))
  await first
  const settled = session.getState().transcript.items
  expect(settled.map(item => item.id)).toEqual(['u:local:0', 'u:local:1'])
  expect(settled[1]).toMatchObject({ kind: 'user', id: 'u:local:1', ordinal: 0, status: undefined })

  fake.answer('session.resume', () => snapshot('run-1', [{ role: 'user', text: 'Kept.' }]))
  fake.resync(['run-1'])
  await vi.waitFor(() => expect(session.getState().transcript.items.map(item => item.id)).toEqual([
    'u:local:1', 'u:local:0'
  ]))
  expect(session.getState().transcript.items[0]).toMatchObject({ kind: 'user', id: 'u:local:1', text: 'Kept.' })
})

it('marks the session working when a turn starts and clears it when the turn settles', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', []))

  fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't1' } })
  expect(session.getState().running).toBe(true)
  expect(fake.gateway.setWorkingSessions).toHaveBeenLastCalledWith(['run-1'])

  fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'Done.', status: 'complete' } })
  expect(session.getState().running).toBe(false)
  expect(fake.gateway.setWorkingSessions).toHaveBeenLastCalledWith([])
})

it('marks the running session a resume reports, and adopts the new runtime id', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', [], { running: true }))
  expect(fake.gateway.setWorkingSessions).toHaveBeenLastCalledWith(['run-1'])

  fake.answer('session.resume', () => snapshot('run-2', [], { running: true }))
  fake.resync(['run-1'])
  await vi.waitFor(() => expect(fake.gateway.setWorkingSessions).toHaveBeenLastCalledWith(['run-2']))
  expect(fake.gateway.setShownSessions).toHaveBeenLastCalledWith(['run-2'])
})

it('clears the working session when it closes mid-turn', async () => {
  const { session, platform } = setup()
  const close = session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', [], { running: true }))
  expect(fake.gateway.setWorkingSessions).toHaveBeenLastCalledWith(['run-1'])

  close()
  expect(fake.gateway.setWorkingSessions).toHaveBeenLastCalledWith([])
})

it('clears the shown sessions when the session closes', async () => {
  const { session, platform } = setup()
  const close = session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', []))

  close()
  expect(fake.gateway.setShownSessions).toHaveBeenLastCalledWith([])
  expect(session.getState()).toEqual({ status: 'idle', transcript: { items: [] }, running: false })
  fake.emit(delta('run-1', 'late', 0))
  expect(session.getState().transcript.items).toEqual([])
})

it('keeps notices in place across a repaint and drops a prompt the host already stored', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  fake.answer('approval.respond', () => ({ status: 'resolved' }))
  await opened(fake, () => snapshot('run-1', [{ role: 'user', text: 'First.' }, { role: 'assistant', text: 'One.' }]))
  fake.emit({ type: 'approval.request', session_id: 'run-1', payload: { prompt_id: 'p1', execution_generation: 1 } })

  // The socket drops while the prompt waits for its answer; the host stored it all the same.
  fake.answer('prompt.submit', () => { throw new Error('dropped') })
  await session.send('Second.')
  fake.answer('session.resume', () => { throw new Error('refused') })
  fake.resync(['run-1'])
  await vi.waitFor(() => expect(lines(session.getState()).at(-1)).toBe(`! ${LOAD_FAILED_NOTICE}`))

  fake.answer('session.resume', () => snapshot('run-1', [
    { role: 'user', text: 'First.' }, { role: 'assistant', text: 'One.' },
    { role: 'user', text: 'Second.' }, { role: 'assistant', text: 'Two.' }
  ]))
  fake.resync(['run-1'])
  await vi.waitFor(() => expect(lines(session.getState())).toEqual([
    'user: First.', 'assistant: One.', `! ${DECLINED_NOTICE.approval}`, 'user: Second.', 'assistant: Two.'
  ]))
})

it('lets go of the connection when the session closes', async () => {
  const { session, platform } = setup()
  const close = session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', []))
  close()
  expect(fake.gateway.stop).toHaveBeenCalledOnce()
})

const twoTurns = [
  { role: 'user', text: 'First.', row_id: 1 },
  { role: 'assistant', text: 'One.', row_id: 2 },
  { role: 'user', text: 'Second.', row_id: 3 },
  { role: 'assistant', text: 'Two.', row_id: 4 }
]

it('retries a turn with a truncating submit, keeps its events while answering, and rebinds row ids', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', twoTurns))
  const admitted = Promise.withResolvers<unknown>()
  fake.answer('prompt.submit', () => admitted.promise)

  const sent = session.retry('u:1/turn/0')
  const before = session.getState().transcript
  expect(session.getState().running).toBe(false)
  expect(fake.request).toHaveBeenLastCalledWith('prompt.submit', {
    session_id: 'run-1',
    text: 'First.',
    truncate_before_row_id: 1,
    confirm_truncate: true,
    confirm_empty_truncate: true,
    confirm_deep_truncate: true,
    rebind_survivor_row_ids: [1, 2, 3, 4]
  })
  expect(before.items.map(item => item.id)).toEqual([
    'u:1', 'replaced:u:1/turn/0', 'replaced:u:3', 'replaced:u:3/turn/0'
  ])
  expect(before.items[0]).toMatchObject({ id: 'u:1', text: 'First.', status: 'sending' })
  expect(before.items[1]).toMatchObject({ replacing: true })
  expect(before.items[2]).toMatchObject({ replacing: true })

  // The new turn's events arrive before prompt.submit answers: one item per id.
  fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't9' } })
  fake.emit({
    type: 'message.delta', session_id: 'run-1',
    payload: { text: 'New reply', turn_id: 't9', segment: 0, offset: 0 }
  })
  const ids = session.getState().transcript.items.map(item => item.id)
  expect(ids).toEqual([
    'u:1', 'replaced:u:1/turn/0', 'replaced:u:3', 'replaced:u:3/turn/0', 'u:1/turn/0'
  ])
  expect(new Set(ids).size).toBe(ids.length)

  admitted.resolve({ survivor_row_id_map: { '1': null }, user_row_id: 21 })
  expect(await sent).toEqual({ ok: true })
  const after = session.getState().transcript
  expect(after.items.map(item => item.id)).toEqual(['u:1', 'u:1/turn/0'])
  expect(after.items[0]).toEqual({ kind: 'user', id: 'u:1', text: 'First.', ordinal: 0, rowId: 21 })
  expect(after.items[1]).toMatchObject({ kind: 'turn', id: 'u:1/turn/0', state: 'running' })
  expect(replyOf(after.items[1] as TurnItem)).toBe('New reply')

  // The new user row id from the first answer is what the next retry targets.
  fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'New reply', status: 'complete' } })
  fake.answer('prompt.submit', () => ({}))
  expect(await session.retry('u:1/turn/0')).toEqual({ ok: true })
  expect(fake.request).toHaveBeenLastCalledWith('prompt.submit', {
    session_id: 'run-1',
    text: 'First.',
    truncate_before_row_id: 21,
    confirm_truncate: true,
    confirm_empty_truncate: true,
    rebind_survivor_row_ids: [21]
  })
})

it('edits a user message and restores the items exactly when the host refuses', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', twoTurns))
  const original = session.getState().transcript
  fake.answer('prompt.submit', () => { throw new Error('refused') })

  expect(await session.edit('u:3', 'Changed.')).toEqual({ ok: false, message: 'refused' })
  expect(fake.request).toHaveBeenLastCalledWith('prompt.submit', {
    session_id: 'run-1',
    text: 'Changed.',
    truncate_before_row_id: 3,
    confirm_truncate: true,
    confirm_empty_truncate: true,
    rebind_survivor_row_ids: [1, 2, 3, 4]
  })
  expect(session.getState().transcript.items).toEqual(original.items)
  expect(session.getState().transcript.items.some(
    item => (item.kind === 'user' || item.kind === 'turn') && item.replacing === true
  )).toBe(false)
})

it('asks to confirm a deep-truncation refusal and sends confirm_deep_truncate once confirmed', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', twoTurns))
  let calls = 0
  fake.answer('prompt.submit', () => {
    if (++calls === 1) {
      throw new HermesError({ kind: 'rpc', code: 4033, message: 'later user turns would be archived' })
    }
    return {}
  })

  expect(await session.edit('u:1', 'Edited.')).toEqual({ ok: false, confirmTurns: 2 })
  expect(lines(session.getState())).toEqual([
    'user: First.', 'assistant: One.', 'user: Second.', 'assistant: Two.'
  ])

  expect(await session.edit('u:1', 'Edited.', { confirmed: true })).toEqual({ ok: true })
  expect(fake.request).toHaveBeenLastCalledWith('prompt.submit', {
    session_id: 'run-1',
    text: 'Edited.',
    truncate_before_row_id: 1,
    confirm_truncate: true,
    confirm_empty_truncate: true,
    confirm_deep_truncate: true,
    rebind_survivor_row_ids: [1, 2, 3, 4]
  })
})

it('resyncs on a stale row id and says the session changed', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  fake.answer('session.resume', () => snapshot('run-1', twoTurns))
  await opened(fake, () => snapshot('run-1', twoTurns))
  fake.answer('prompt.submit', () => {
    throw new HermesError({ kind: 'rpc', code: 4018, message: 'target row_id not found' })
  })

  expect(await session.retry('u:3/turn/0')).toEqual({ ok: false, message: STALE_TARGET_MESSAGE })
  await vi.waitFor(() => expect(
    fake.request.mock.calls.filter(([method]) => method === 'session.resume')
  ).toHaveLength(2))
  expect(lines(session.getState())).toEqual([
    'user: First.', 'assistant: One.', 'user: Second.', 'assistant: Two.'
  ])
})

it('refuses retry and edit while a turn runs or while not connected', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', twoTurns))

  fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't9' } })
  expect(await session.retry('u:1/turn/0')).toEqual({ ok: false, message: RUNNING_REASON })
  expect(await session.edit('u:1', 'No.')).toEqual({ ok: false, message: RUNNING_REASON })
  expect(fake.request).not.toHaveBeenCalledWith('prompt.submit', expect.anything())

  fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'Done', status: 'complete' } })
  fake.drop()
  expect(await session.retry('u:1/turn/0')).toEqual({ ok: false, message: NOT_CONNECTED_REASON })
  expect(await session.edit('u:1', 'No.')).toEqual({ ok: false, message: NOT_CONNECTED_REASON })
})

it('repaints around an edit in flight from a snapshot that still holds the replaced rows', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  await opened(fake, () => snapshot('run-1', twoTurns))
  const admitted = Promise.withResolvers<unknown>()
  let submitted = 0
  fake.answer('prompt.submit', () => {
    if (++submitted === 1) return admitted.promise
    return {}
  })

  const sent = session.edit('u:3', 'Changed.')
  fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't9' } })
  fake.emit({
    type: 'message.delta', session_id: 'run-1',
    payload: { text: 'Rewritten', turn_id: 't9', segment: 0, offset: 0 }
  })
  fake.answer('session.resume', () => snapshot('run-1', twoTurns))
  fake.resync(['run-1'])
  await vi.waitFor(() => expect(
    fake.request.mock.calls.filter(([method]) => method === 'session.resume')
  ).toHaveLength(2))

  const inFlight = session.getState().transcript
  const ids = inFlight.items.map(item => item.id)
  expect(ids).toEqual([
    'u:1', 'u:1/turn/0', 'u:3', 'replaced:u:3/turn/0', 'u:3/turn/0'
  ])
  expect(new Set(ids).size).toBe(ids.length)
  expect(inFlight.items[2]).toMatchObject({ id: 'u:3', text: 'Changed.', status: 'sending' })
  expect(inFlight.items[3]).toMatchObject({ id: 'replaced:u:3/turn/0', replacing: true })

  admitted.resolve({})
  expect(await sent).toEqual({ ok: true })
  expect(session.getState().transcript.items.map(item => item.id)).toEqual([
    'u:1', 'u:1/turn/0', 'u:3', 'u:3/turn/0'
  ])
})

it('keeps a failed prompt that repeats an earlier one when the host did not store it', async () => {
  const { session, platform } = setup()
  session.open(testHost.id, STORED)
  const fake = platform.latest()
  const stored = [{ role: 'user', text: 'yes' }, { role: 'assistant', text: 'Done.' }]
  await opened(fake, () => snapshot('run-1', stored))

  fake.answer('prompt.submit', () => { throw new Error('dropped') })
  await session.send('yes')
  fake.answer('session.resume', () => snapshot('run-1', stored))
  fake.resync(['run-1'])
  await vi.waitFor(() => expect(fake.request).toHaveBeenCalledTimes(3))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(lines(session.getState())).toEqual(['user: yes', 'assistant: Done.', 'user: yes [failed]'])
})
