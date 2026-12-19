import type { GatewayEvent, TranscriptMessage } from '@xolo/hermes-client/gateway'
import { expect, it } from 'vitest'
import { beginRewrite } from './actions'
import { applyEvent } from './events'
import { itemsFromHistory } from './history'
import type {
  NoticeItem,
  ToolPart,
  TranscriptState,
  TurnItem,
  UserItem
} from './model'
import { readSessionSnapshot, repaint, replayAfter, type SessionSnapshot } from './repaint'

const at = 1_700_000_000_000

const frame = (type: GatewayEvent['type'], payload?: unknown, seq?: number): GatewayEvent => {
  const event = { type, payload: payload as GatewayEvent['payload'] } as GatewayEvent
  if (seq !== undefined) event.seq = seq
  return event
}

const snapshotOf = (
  rows: TranscriptMessage[],
  extra: Partial<SessionSnapshot> = {}
): SessionSnapshot => ({ rows, running: false, ...extra })

/** The state a cold open of these rows draws: what `repaint` of an empty state gives. */
const drawnFrom = (rows: TranscriptMessage[]): TranscriptState => ({
  items: itemsFromHistory(rows, { firstOrdinal: 0 })
})

/** A delta as the host stamps it: its segment counts the interims before it, its offset is into the segment. */
const segmentDelta = (text: string, segment: number, offset: number): GatewayEvent =>
  frame('message.delta', { text, turn_id: 't1', segment, offset })

/** The texts of a turn's text parts, in order. */
const texts = (state: TranscriptState): string[] =>
  turns(state).at(-1)!.parts.flatMap(part => (part.kind === 'text' ? [part.text] : []))

const withEvents = (state: TranscriptState, events: GatewayEvent[]): TranscriptState =>
  events.reduce((next, event) => applyEvent(next, event, at), state)

const turns = (state: TranscriptState): TurnItem[] =>
  state.items.filter((item): item is TurnItem => item.kind === 'turn')

const tools = (turn: TurnItem): ToolPart[] =>
  turn.parts.filter((part): part is ToolPart => part.kind === 'tool')

const ids = (state: TranscriptState): string[] => state.items.map(item => item.id)

// A stored session: one question, a call, the reply.
const askRows: TranscriptMessage[] = [
  { role: 'user', text: 'List the files', row_id: 1 },
  { role: 'assistant', text: 'Let me look.', row_id: 2 },
  { role: 'tool', name: 'terminal', tool_call_id: 'call-1', context: 'ls', args: { command: 'ls' }, row_id: 3 },
  { role: 'assistant', text: 'There are two files.', row_id: 4 }
]

// ---- readSessionSnapshot ---------------------------------------------------------------------

it('reads the rows, the running flag, the inflight turn, the sequence and the start time', () => {
  expect(
    readSessionSnapshot({
      session_id: 'run-1',
      messages: [{ role: 'user', text: 'Hi' }, 'junk', null, { text: 'no role' }],
      running: true,
      last_sequence: 12,
      turn_started_at: 1_700_000_000.25,
      inflight: {
        assistant: 'Partial',
        error: 'The provider failed.',
        error_surface: { retryable: true }
      }
    })
  ).toEqual({
    rows: [{ role: 'user', text: 'Hi' }],
    running: true,
    lastSequence: 12,
    turnStartedAt: 1_700_000_000_250,
    inflight: { assistant: 'Partial', error: 'The provider failed.', retryable: true }
  })
})

it('reads an idle session with nothing else to say', () => {
  expect(readSessionSnapshot({ messages: [] })).toEqual({ rows: [], running: false })
})

it('skips an inflight error that is blank, and fields of the wrong type', () => {
  expect(
    readSessionSnapshot({
      messages: [],
      running: 'yes',
      last_sequence: 'x',
      turn_started_at: 0,
      inflight: { assistant: 7, error: '  ', error_surface: { retryable: 'no' } }
    })
  ).toEqual({ rows: [], running: false, inflight: { assistant: '' } })
})

it('reads no snapshot from an answer without rows', () => {
  expect(readSessionSnapshot(undefined)).toBeUndefined()
  expect(readSessionSnapshot('x')).toBeUndefined()
  expect(readSessionSnapshot({ session_id: 'run-1' })).toBeUndefined()
})

// ---- Rule 1: the stored rows are authoritative -----------------------------------------------

it('rebuilds the items from the stored rows', () => {
  const state = repaint({ items: [] }, snapshotOf(askRows))
  expect(state).toEqual({ items: itemsFromHistory(askRows, { firstOrdinal: 0 }) })
  expect(state.openTurn).toBeUndefined()
})

it('drops what the rows no longer hold', () => {
  const drawn = drawnFrom(askRows)
  const state = repaint(drawn, snapshotOf(askRows.slice(0, 2)))
  expect(ids(state)).toEqual(['u:1', 'u:1/turn/0'])
  expect(tools(turns(state)[0]!)).toEqual([])
})

it('shows a stored failed turn as failed', () => {
  const state = repaint(
    { items: [] },
    snapshotOf([
      { role: 'user', text: 'Go', row_id: 1 },
      { role: 'assistant', text: 'The provider failed.', display_kind: 'failed_turn', row_id: 2 }
    ])
  )
  expect(turns(state)[0]).toMatchObject({ state: 'failed', error: { message: 'The provider failed.' } })
})

// ---- Rule 2: live details survive ------------------------------------------------------------

/** A turn this device watched: the tool's output, summary, duration and delegated tasks arrived. */
const watched = (): TranscriptState =>
  withEvents({ items: [{ kind: 'user', id: 'u:1', text: 'List the files', ordinal: 0, rowId: 1 }] }, [
    frame('message.start', { turn_id: 't1' }),
    frame('reasoning.delta', { text: 'Think' }),
    frame('message.delta', { text: 'Let me look.', turn_id: 't1', segment: 0, offset: 0 }),
    frame('tool.start', { tool_id: 'call-1', name: 'terminal', context: 'ls', args: { command: 'ls' } }),
    frame('subagent.start', { subagent_id: 'sa-1', goal: 'Check', task_index: 0, task_count: 1 }),
    frame('tool.complete', {
      tool_id: 'call-1',
      summary: 'Listed 2 files',
      result_text: 'a.txt\nb.txt',
      duration_s: 0.4
    }),
    frame('message.delta', { text: 'There are two files.', turn_id: 't1', segment: 1, offset: 0 }),
    frame('message.complete', { text: 'There are two files.', status: 'complete' })
  ])

it('copies the details only live events carried onto the rebuilt tool part with the same id', () => {
  const state = repaint(watched(), snapshotOf(askRows))
  const [part] = tools(turns(state)[0]!)
  expect(part).toMatchObject({
    id: 'tool:call-1',
    summary: 'Listed 2 files',
    output: 'a.txt\nb.txt',
    durationS: 0.4,
    startedAt: at,
    tasks: [{ key: 'sa-1', goal: 'Check', status: 'running' }],
    // The stored row's own fields stay.
    context: 'ls',
    args: { command: 'ls' },
    state: 'done'
  })
})

it('copies a turn’s timings and turn id, and the reasoning timings', () => {
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'List the files', row_id: 1 },
    { role: 'assistant', text: 'Let me look.', reasoning: 'Think', row_id: 2 }
  ]
  const state = repaint(watched(), snapshotOf(rows))
  const [turn] = turns(state)
  expect(turn).toMatchObject({ turnId: 't1', startedAt: at, endedAt: at })
  expect(turn?.parts[0]).toMatchObject({
    kind: 'reasoning',
    id: 'u:1/turn/0/reasoning/0',
    startedAt: at,
    endedAt: at
  })
})

it('copies nothing onto a part the snapshot no longer has', () => {
  // The host truncated the session after the question: the call and its output are gone.
  const state = repaint(watched(), snapshotOf(askRows.slice(0, 1)))
  expect(state.items).toEqual([{ kind: 'user', id: 'u:1', text: 'List the files', ordinal: 0, rowId: 1 }])

  // A new call with another id gets nothing from the old one.
  const other: TranscriptMessage[] = [
    ...askRows.slice(0, 2),
    { role: 'tool', name: 'terminal', tool_call_id: 'call-9', row_id: 3 }
  ]
  const [part] = tools(turns(repaint(watched(), snapshotOf(other)))[0]!)
  expect(part).toEqual({ kind: 'tool', id: 'tool:call-9', name: 'terminal', toolKind: 'run', state: 'done' })
})

it('keeps a call this device saw fail as failed, and the stored diff over the live one', () => {
  const drawn = withEvents({ items: [{ kind: 'user', id: 'u:1', text: 'Edit', ordinal: 0, rowId: 1 }] }, [
    frame('message.start', { turn_id: 't1' }),
    frame('tool.start', { tool_id: 'e1', name: 'patch' }),
    frame('tool.complete', { tool_id: 'e1', error: 'no match', inline_diff: 'live diff' }),
    frame('tool.start', { tool_id: 'e2', name: 'patch' }),
    frame('tool.complete', { tool_id: 'e2', inline_diff: 'live diff 2' }),
    frame('message.complete', { text: 'Done', status: 'complete' })
  ])
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'Edit', row_id: 1 },
    { role: 'tool', name: 'patch', tool_call_id: 'e1', row_id: 2 },
    {
      role: 'tool',
      name: 'patch',
      tool_call_id: 'e2',
      display_metadata: { tool_result_metadata: { inline_diff: 'stored diff' } },
      row_id: 3
    }
  ]
  const [failed, kept] = tools(turns(repaint(drawn, snapshotOf(rows)))[0]!)
  expect(failed).toMatchObject({ state: 'failed', diff: 'live diff' })
  expect(kept).toMatchObject({ state: 'done', diff: 'stored diff' })
})

it('settles a call whose completion was missed by its stored row', () => {
  const drawn = withEvents({ items: [{ kind: 'user', id: 'u:1', text: 'Go', ordinal: 0, rowId: 1 }] }, [
    frame('message.start', { turn_id: 't1' }),
    frame('tool.start', { tool_id: 'call-1', name: 'terminal' })
  ])
  const state = repaint(
    drawn,
    snapshotOf([
      { role: 'user', text: 'Go', row_id: 1 },
      { role: 'tool', name: 'terminal', tool_call_id: 'call-1', row_id: 2 },
      { role: 'assistant', text: 'Done.', row_id: 3 }
    ])
  )
  expect(turns(state)[0]).toMatchObject({ state: 'complete' })
  expect(tools(turns(state)[0]!)[0]).toMatchObject({ state: 'done', startedAt: at })
  expect(state.openTurn).toBeUndefined()
})

// ---- Rule 3: the running turn continues ------------------------------------------------------

const runningRows: TranscriptMessage[] = [{ role: 'user', text: 'Count', row_id: 1 }]

/** A turn that streamed "One, " and then lost the rest. */
const partway = (): TranscriptState =>
  withEvents({ items: [{ kind: 'user', id: 'u:1', text: 'Count', ordinal: 0, rowId: 1 }] }, [
    frame('message.start', { turn_id: 't1' }),
    frame('message.delta', { text: 'One, ', turn_id: 't1', segment: 0, offset: 0 }, 3)
  ])

it('keeps the running turn, with its text replaced by the longer inflight text', () => {
  const drawn = partway()
  const state = repaint(
    drawn,
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, two, ' }, lastSequence: 5 })
  )
  expect(turns(state)[0]).toMatchObject({
    id: 'u:1/turn/0',
    turnId: 't1',
    state: 'running',
    parts: [{ kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'One, two, ', streaming: true }]
  })
  expect(state.openTurn).toMatchObject({ id: 'u:1/turn/0', turnId: 't1', segment: 0 })
  // The part and its ids are the drawn turn's, not a new turn's.
  expect(turns(state)[0]!.startedAt).toBe(at)
})

it('keeps the text it has when the inflight text is not longer', () => {
  const drawn = partway()
  const state = repaint(drawn, snapshotOf(runningRows, { running: true, inflight: { assistant: 'One' } }))
  expect(state).toBe(drawn)
})

it('adds only the rest of the inflight text after a tool call, as a new part', () => {
  const drawn = withEvents(partway(), [
    frame('tool.start', { tool_id: 'call-1', name: 'terminal' })
  ])
  const state = repaint(
    drawn,
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, then two.' } })
  )
  expect(turns(state)[0]!.parts.map(part => [part.kind, part.id])).toEqual([
    ['text', 'u:1/turn/0/text/0'],
    ['tool', 'tool:call-1'],
    ['text', 'u:1/turn/0/text/1']
  ])
  expect(turns(state)[0]!.parts[2]).toMatchObject({ text: 'then two.', segment: 0, streaming: true })
  expect(state.openTurn).toMatchObject({ textParts: 2 })
})

it('takes the inflight text whole when the turn’s only text part lost a stretch of deltas', () => {
  const drawn = withEvents(partway(), [
    // A chunk past a gap is appended as it is (§4.2).
    frame('message.delta', { text: 'four', turn_id: 't1', segment: 0, offset: 12 })
  ])
  const state = repaint(
    drawn,
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, two, three, four' } })
  )
  expect(turns(state)[0]!.parts).toEqual([
    { kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'One, two, three, four', streaming: true }
  ])
})

it('keeps a turn of several text parts as it is when the inflight text is not an extension of it', () => {
  const drawn = withEvents(partway(), [
    frame('message.interim', { segment: 0 }),
    frame('message.delta', { text: 'two', turn_id: 't1', segment: 1, offset: 0 })
  ])
  const state = repaint(drawn, snapshotOf(runningRows, { running: true, inflight: { assistant: 'Zero, one, two, three' } }))
  expect(turns(state)[0]!.parts.map(part => part.kind === 'text' && part.text)).toEqual(['One, ', 'two'])
})

// The host's segment counts the interims before a delta, and its offset is into that segment. The
// snapshot's text is every segment joined, so where the live deltas continue is for them to say.

it('puts the rest of the inflight text in the segment after an interim, and the reply is not doubled', () => {
  const drawn = withEvents(
    { items: [{ kind: 'user', id: 'u:1', text: 'Count', ordinal: 0, rowId: 1 }] },
    [
      frame('message.start', { turn_id: 't1' }),
      segmentDelta('Checking. ', 0, 0),
      frame('message.interim', { turn_id: 't1', segment: 0 }),
      frame('tool.start', { tool_id: 'c1', name: 'terminal' }),
      frame('tool.complete', { tool_id: 'c1', result_text: 'ok' })
    ]
  )
  const repainted = repaint(
    drawn,
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'Checking. Two files' } })
  )
  expect(turns(repainted)[0]!.parts.map(part => [part.id, part.kind === 'text' ? part.segment : '-'])).toEqual([
    ['u:1/turn/0/text/0', 0],
    ['tool:c1', '-'],
    ['u:1/turn/0/text/1', 1]
  ])
  expect(repainted.openTurn).toMatchObject({ segment: 1, sealed: false, textParts: 2, guessed: true })

  const streaming = withEvents(repainted, [segmentDelta(' here.', 1, 9)])
  expect(texts(streaming)).toEqual(['Checking. ', 'Two files here.'])
  expect(streaming.openTurn!.guessed).toBeUndefined()

  const done = withEvents(streaming, [frame('message.complete', { text: 'Two files here.', status: 'complete' })])
  expect(texts(done)).toEqual(['Checking. ', 'Two files here.'])
})

it('places the segment boundary on a cold open, from the first delta’s offset', () => {
  const cold = repaint(
    { items: [] },
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'Checking. Two files' } })
  )
  expect(texts(cold)).toEqual(['Checking. Two files'])
  expect(cold.openTurn).toMatchObject({ segment: 0, guessed: true })

  const streaming = withEvents(cold, [segmentDelta(' here.', 1, 9)])
  expect(turns(streaming)[0]!.parts.map(part => part.kind === 'text' && [part.id, part.segment, part.text])).toEqual([
    ['u:1/turn/0/text/0', 0, 'Checking. '],
    ['u:1/turn/0/text/1', 1, 'Two files here.']
  ])
  expect(streaming.openTurn).toMatchObject({ segment: 1, textParts: 2 })

  const done = withEvents(streaming, [frame('message.complete', { text: 'Two files here.', status: 'complete' })])
  expect(texts(done)).toEqual(['Checking. ', 'Two files here.'])
})

it('keeps the text before the last reply when the completion is the first event after a repaint', () => {
  // The interim and the second segment were lost, and the snapshot already holds all of it: only
  // the completion is replayed after it.
  const lost = repaint(partway(), snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, two.' } }))
  const done = replayAfter(
    lost,
    [frame('message.complete', { text: 'two.', status: 'complete' }, 9)],
    8,
    at
  )
  expect(turns(done)[0]!.parts.map(part => part.kind === 'text' && [part.id, part.text, part.streaming])).toEqual([
    ['u:1/turn/0/text/0', 'One, ', false],
    ['u:1/turn/0/text/1', 'two.', false]
  ])
  expect(done.openTurn).toBeUndefined()

  // A cold open holds every segment the same way.
  const cold = repaint(
    { items: [] },
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'Checking. Two files.' } })
  )
  const settled = withEvents(cold, [frame('message.complete', { text: 'Two files.', status: 'complete' })])
  expect(texts(settled)).toEqual(['Checking. ', 'Two files.'])

  // A completion that is the whole text, or not its end, replaces it as before (§4.2).
  expect(texts(withEvents(cold, [frame('message.complete', { text: 'Checking. Two files.', status: 'complete' })])))
    .toEqual(['Checking. Two files.'])
  expect(texts(withEvents(cold, [frame('message.complete', { text: 'Final', status: 'complete' })])))
    .toEqual(['Final'])
})

it('places the boundary when the interim was lost, and when the next delta opens a segment', () => {
  // The host sealed segment 0 while the client was away: the snapshot's text spans two.
  const lost = repaint(partway(), snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, two' } }))
  expect(texts(lost)).toEqual(['One, two'])
  expect(texts(withEvents(lost, [segmentDelta('!', 1, 3)]))).toEqual(['One, ', 'two!'])

  // The next delta is the first of segment 1: everything the snapshot holds is before it.
  expect(texts(withEvents(lost, [segmentDelta('Next', 1, 0)]))).toEqual(['One, two', 'Next'])
})

it('relabels the snapshot’s text for a delta in segment 0, and keeps a delta it already holds out', () => {
  const cold = repaint({ items: [] }, snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, two' } }))
  const state = withEvents(cold, [segmentDelta('two', 0, 5), segmentDelta(', three', 0, 8)])
  expect(texts(state)).toEqual(['One, two, three'])
  expect(state.openTurn!.guessed).toBeUndefined()
})

it('ends the guess at an interim', () => {
  const cold = repaint({ items: [] }, snapshotOf(runningRows, { running: true, inflight: { assistant: 'A' } }))
  const state = withEvents(cold, [frame('message.interim', { turn_id: 't1', segment: 0 }), segmentDelta('B', 1, 0)])
  expect(texts(state)).toEqual(['A', 'B'])
  expect(state.openTurn!.guessed).toBeUndefined()
})

it('keeps the guess open across a repaint that adds nothing', () => {
  const once = repaint({ items: [] }, snapshotOf(runningRows, { running: true, inflight: { assistant: 'One' } }))
  const again = repaint(once, snapshotOf(runningRows, { running: true, inflight: { assistant: 'One' } }))
  expect(again).toBe(once)
  expect(again.openTurn!.guessed).toBe(true)
})

it('does not put inflight text before a call it does not extend', () => {
  const drawn = withEvents(partway(), [frame('tool.start', { tool_id: 'call-1', name: 'terminal' })])
  const state = repaint(drawn, snapshotOf(runningRows, { running: true, inflight: { assistant: 'Zero, one, two' } }))
  expect(state).toBe(drawn)
})

it('takes the running turn’s start from the snapshot', () => {
  const state = repaint(
    partway(),
    snapshotOf(runningRows, { running: true, turnStartedAt: 1_700_000_100_000 })
  )
  expect(turns(state)[0]!.startedAt).toBe(1_700_000_100_000)
})

it('drops a drawn running turn the snapshot does not say is running', () => {
  const state = repaint(partway(), snapshotOf(runningRows))
  expect(ids(state)).toEqual(['u:1'])
  expect(state.openTurn).toBeUndefined()
})

it('continues a running turn the client never saw: a cold open of a session mid-reply', () => {
  const state = repaint(
    { items: [] },
    snapshotOf(runningRows, {
      running: true,
      inflight: { assistant: 'One, two' },
      turnStartedAt: 1_700_000_100_000
    })
  )
  expect(turns(state)[0]).toEqual({
    kind: 'turn',
    id: 'u:1/turn/0',
    state: 'running',
    parts: [{ kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'One, two', streaming: true }],
    rowIds: [],
    startedAt: 1_700_000_100_000
  })
  expect(state.openTurn).toEqual({ id: 'u:1/turn/0', textParts: 1, reasoningParts: 0, segment: 0, guessed: true })

  // The next deltas carry on, and one the snapshot holds is not doubled.
  const next = withEvents(state, [
    frame('message.delta', { text: 'two', turn_id: 't1', segment: 0, offset: 5 }),
    frame('message.delta', { text: ', three', turn_id: 't1', segment: 0, offset: 8 })
  ])
  expect(turns(next)[0]!.parts).toMatchObject([{ text: 'One, two, three' }])
})

it('starts an empty running turn when the host runs one that has said nothing yet', () => {
  const state = repaint({ items: [] }, snapshotOf(runningRows, { running: true }))
  expect(turns(state)[0]).toMatchObject({ id: 'u:1/turn/0', state: 'running', parts: [] })
  expect(state.openTurn).toMatchObject({ id: 'u:1/turn/0' })
})

it('adopts the turn the rows hold in part, and adds the text they lack', () => {
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'List the files', row_id: 1 },
    { role: 'assistant', text: 'Let me look.', row_id: 2 },
    { role: 'tool', name: 'terminal', tool_call_id: 'call-1', row_id: 3 }
  ]
  const state = repaint(
    { items: [] },
    snapshotOf(rows, { running: true, inflight: { assistant: 'Let me look.There are' } })
  )
  expect(turns(state)).toHaveLength(1)
  expect(turns(state)[0]).toMatchObject({ id: 'u:1/turn/0', state: 'running', rowIds: [2, 3] })
  expect(turns(state)[0]!.parts.map(part => [part.id, part.kind === 'text' ? part.text : ''])).toEqual([
    ['u:1/turn/0/text/0', 'Let me look.'],
    ['tool:call-1', ''],
    ['u:1/turn/0/text/1', 'There are']
  ])
})

it('adopts a turn the rows hold in part when its stored text differs from what was streamed', () => {
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'List the files', row_id: 1 },
    { role: 'assistant', text: 'Let me look.', row_id: 2 },
    { role: 'tool', name: 'terminal', tool_call_id: 'call-1', row_id: 3 }
  ]
  // The host streamed the text with a line break the stored row does not keep.
  const state = repaint(
    { items: [] },
    snapshotOf(rows, { running: true, inflight: { assistant: 'Let me look.\n\n' } })
  )
  expect(turns(state)).toHaveLength(1)
  expect(turns(state)[0]).toMatchObject({ id: 'u:1/turn/0', state: 'running' })
})

it('does not take a finished reply for the running turn', () => {
  // The last reply is stored in full; the running turn is another one with its own text.
  const state = repaint(
    { items: [] },
    snapshotOf(askRows, { running: true, inflight: { assistant: 'Starting' } })
  )
  expect(turns(state).map(turn => turn.state)).toEqual(['complete', 'running'])
  expect(turns(state)[1]).toMatchObject({ id: 'u:1/turn/1', parts: [{ text: 'Starting' }] })
})

// ---- §4.3 case 3: a failure the host kept ----------------------------------------------------

it('fails the turn when the inflight turn has an error, keeping the partial text', () => {
  const state = repaint(
    { items: [] },
    snapshotOf(runningRows, {
      inflight: { assistant: 'One, tw', error: 'The provider failed.', retryable: true }
    })
  )
  expect(turns(state)[0]).toEqual({
    kind: 'turn',
    id: 'u:1/turn/0',
    state: 'failed',
    error: { message: 'The provider failed.', retryable: true },
    parts: [{ kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'One, tw', streaming: false }],
    rowIds: []
  })
  expect(state.openTurn).toBeUndefined()
})

it('fails the turn the client was building, settling what was running', () => {
  const drawn = withEvents(partway(), [frame('tool.start', { tool_id: 'call-1', name: 'terminal' })])
  const state = repaint(drawn, snapshotOf(runningRows, { inflight: { assistant: 'One, ', error: 'Boom' } }))
  const [turn] = turns(state)
  expect(turn).toMatchObject({ id: 'u:1/turn/0', turnId: 't1', state: 'failed', error: { message: 'Boom' } })
  expect(turn!.parts.map(part => part.kind === 'text' ? part.streaming : part.kind === 'tool' && part.state)).toEqual([
    false,
    'done'
  ])
  expect(state.openTurn).toBeUndefined()
})

it('keeps what a turn this device saw fail held, when the rows lack the turn and the host kept it', () => {
  const drawn = withEvents({ items: [{ kind: 'user', id: 'u:1', text: 'Count', ordinal: 0, rowId: 1 }] }, [
    frame('message.start', { turn_id: 't1' }),
    segmentDelta('Checking.', 0, 0),
    frame('tool.start', { tool_id: 'c1', name: 'terminal' }),
    frame('tool.complete', { tool_id: 'c1', result_text: 'ok' }),
    frame('message.complete', { status: 'error', error: 'Boom' })
  ])
  expect(drawn.openTurn).toBeUndefined()

  const state = repaint(drawn, snapshotOf(runningRows, { inflight: { assistant: 'Checking.', error: 'Boom' } }))
  expect(state).toBe(drawn)
  const [turn] = turns(state)
  expect(turn).toMatchObject({ id: 'u:1/turn/0', turnId: 't1', state: 'failed', startedAt: at, endedAt: at })
  expect(tools(turn!)[0]).toMatchObject({ id: 'tool:c1', output: 'ok' })
})

it('keeps a turn this device saw fail when the rows hold part of it', () => {
  const drawn = withEvents({ items: [{ kind: 'user', id: 'u:1', text: 'Go', ordinal: 0, rowId: 1 }] }, [
    frame('message.start', { turn_id: 't1' }),
    frame('tool.start', { tool_id: 'c1', name: 'terminal' }),
    frame('tool.complete', { tool_id: 'c1', result_text: 'ok' }),
    frame('message.complete', { status: 'error', error: 'Boom' })
  ])
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'Go', row_id: 1 },
    { role: 'tool', name: 'terminal', tool_call_id: 'c1', row_id: 2 }
  ]
  const state = repaint(drawn, snapshotOf(rows, { inflight: { assistant: '', error: 'Boom' } }))
  expect(turns(state)).toHaveLength(1)
  expect(turns(state)[0]).toMatchObject({ turnId: 't1', state: 'failed', error: { message: 'Boom' } })
  expect(tools(turns(state)[0]!)[0]).toMatchObject({ output: 'ok' })
})

it('does not fail a turn twice: a stored failed_turn row has said it', () => {
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'Count', row_id: 1 },
    { role: 'assistant', text: 'The provider failed.', display_kind: 'failed_turn', row_id: 2 }
  ]
  const state = repaint({ items: [] }, snapshotOf(rows, { inflight: { assistant: '', error: 'raw error' } }))
  expect(turns(state)).toHaveLength(1)
  expect(turns(state)[0]!.error).toEqual({ message: 'The provider failed.' })
})

// ---- Rule 4: prompts the host has not admitted -----------------------------------------------

const local = (n: number, text: string, ordinal: number, status: UserItem['status']): UserItem => ({
  kind: 'user',
  id: `u:local:${n}`,
  text,
  ordinal,
  ...(status === undefined ? {} : { status })
})

it('keeps a prompt still sending, or failed, after the stored rows', () => {
  const drawn: TranscriptState = {
    items: [...drawnFrom(askRows).items, local(1, 'Another', 1, 'sending'), local(2, 'And more', 2, 'failed')]
  }
  const state = repaint(drawn, snapshotOf(askRows))
  expect(state.items.slice(0, 2)).toEqual(drawnFrom(askRows).items)
  expect(state.items.slice(2)).toEqual([local(1, 'Another', 1, 'sending'), local(2, 'And more', 2, 'failed')])
  // The prompt, and not only its place, is what was drawn.
  expect(state.items[2]).toBe(drawn.items[2])
})

it('numbers a kept prompt after the stored messages when the rows moved on', () => {
  const rows: TranscriptMessage[] = [
    ...askRows,
    { role: 'user', text: 'From the desktop', row_id: 5 },
    { role: 'assistant', text: 'Hello', row_id: 6 }
  ]
  const drawn: TranscriptState = { items: [...drawnFrom(askRows).items, local(1, 'Mine', 1, 'sending')] }
  const kept = repaint(drawn, snapshotOf(rows)).items.at(-1)
  expect(kept).toEqual(local(1, 'Mine', 2, 'sending'))
})

it('takes the prompt the host stored for the stored message, under the id it was drawn with', () => {
  const drawn: TranscriptState = {
    items: [...drawnFrom(askRows).items, local(1, 'Another', 1, 'sending')]
  }
  const rows: TranscriptMessage[] = [...askRows, { role: 'user', text: 'Another', row_id: 5, timestamp: 100 }]
  const state = repaint(drawn, snapshotOf(rows))
  expect(state.items.at(-1)).toEqual({
    kind: 'user',
    id: 'u:local:1',
    text: 'Another',
    ordinal: 1,
    rowId: 5,
    at: 100_000
  })
  expect(state.items.filter(item => item.kind === 'user')).toHaveLength(2)
})

it('matches prompts that repeat a text by their ordinals', () => {
  const drawn: TranscriptState = {
    items: [local(1, 'yes', 0, 'sending'), local(2, 'yes', 1, 'sending')]
  }
  const state = repaint(drawn, snapshotOf([{ role: 'user', text: 'yes', row_id: 7 }]))
  expect(state.items).toEqual([
    { kind: 'user', id: 'u:local:1', text: 'yes', ordinal: 0, rowId: 7 },
    local(2, 'yes', 1, 'sending')
  ])
})

it('does not take another client’s message for the prompt when the text differs', () => {
  const drawn: TranscriptState = { items: [local(1, 'Mine', 0, 'sending')] }
  const state = repaint(drawn, snapshotOf([{ role: 'user', text: 'Theirs', row_id: 1 }]))
  expect(state.items).toEqual([
    { kind: 'user', id: 'u:1', text: 'Theirs', ordinal: 0, rowId: 1 },
    local(1, 'Mine', 1, 'sending')
  ])
})

// ---- Rule 5: a retry or edit in flight -------------------------------------------------------

it('keeps a retry in flight, its replacing marks and the new turn when the snapshot predates the cut', () => {
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'First.', row_id: 1 },
    { role: 'assistant', text: 'One.', row_id: 2 },
    { role: 'user', text: 'Second.', row_id: 3 },
    { role: 'assistant', text: 'Two.', row_id: 4 }
  ]
  const drawn = drawnFrom(rows)
  const began = beginRewrite(drawn, { kind: 'retry', targetId: 'u:3' })
  const streaming = withEvents(began, [
    frame('message.start', { turn_id: 't9' }),
    frame('message.delta', { text: 'Again', turn_id: 't9', segment: 0, offset: 0 })
  ])
  // The snapshot still holds the rows the retry is about to replace.
  const state = repaint(streaming, snapshotOf(rows))
  expect(ids(state)).toEqual(['u:1', 'u:1/turn/0', 'u:3', 'replaced:u:3/turn/0', 'u:3/turn/0'])
  expect(new Set(ids(state)).size).toBe(ids(state).length)
  expect(state.items.find(item => item.id === 'replaced:u:3/turn/0')).toMatchObject({ replacing: true })
  expect(state.items.find(item => item.id === 'u:3')).toMatchObject({ status: 'sending', text: 'Second.' })
  expect(turns(state).at(-1)).toMatchObject({ id: 'u:3/turn/0', state: 'running' })
  expect(state.openTurn?.id).toBe('u:3/turn/0')
  expect(state.pendingAction?.targetId).toBe('u:3')
})

it('an edit in flight still shows its new text after a repaint from the old rows', () => {
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'First.', row_id: 1 },
    { role: 'assistant', text: 'One.', row_id: 2 }
  ]
  const began = beginRewrite(drawnFrom(rows), { kind: 'edit', targetId: 'u:1', text: 'Edited.' })
  const state = repaint(began, snapshotOf(rows))
  expect(state.items[0]).toMatchObject({ id: 'u:1', text: 'Edited.', status: 'sending' })
  expect(state.items[1]).toMatchObject({ id: 'replaced:u:1/turn/0', replacing: true })
  expect(state.items).toHaveLength(2)
})

// ---- Rule 6: ids keep their values -----------------------------------------------------------

it('keeps the id of a message sent from this device, and names its turn after it', () => {
  const drawn = withEvents({ items: [local(1, 'Count', 0, 'sending')] }, [
    frame('message.start', { turn_id: 't1' }),
    frame('message.delta', { text: 'One', turn_id: 't1', segment: 0, offset: 0 }),
    frame('tool.start', { tool_id: 'call-1', name: 'terminal' }),
    frame('tool.complete', { tool_id: 'call-1', result_text: 'ok' }),
    frame('message.complete', { text: 'One', status: 'complete' })
  ])
  expect(ids(drawn)).toEqual(['u:local:1', 'u:local:1/turn/0'])

  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'Count', row_id: 9 },
    { role: 'assistant', text: 'One', reasoning: 'Why', row_id: 10 },
    { role: 'tool', name: 'terminal', tool_call_id: 'call-1', row_id: 11 }
  ]
  const state = repaint(drawn, snapshotOf(rows))
  expect(ids(state)).toEqual(['u:local:1', 'u:local:1/turn/0'])
  expect(state.items[0]).toMatchObject({ rowId: 9, ordinal: 0 })
  expect(turns(state)[0]!.parts.map(part => part.id)).toEqual([
    'u:local:1/turn/0/reasoning/0',
    'u:local:1/turn/0/text/0',
    'tool:call-1'
  ])
  expect(tools(turns(state)[0]!)[0]).toMatchObject({ output: 'ok' })
})

it('names the turns an automation added after a message by that message’s drawn id', () => {
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'Hi', row_id: 1 },
    { role: 'assistant', text: 'Hello', row_id: 2 },
    { role: 'assistant', text: 'Compacted.', row_id: 3, row_kind: 'compaction' },
    { role: 'assistant', text: 'After', row_id: 4 }
  ]
  const drawn: TranscriptState = { items: [local(1, 'Hi', 0, undefined)] }
  expect(ids(repaint(drawn, snapshotOf(rows)))).toEqual([
    'u:local:1',
    'u:local:1/turn/0',
    'notice:0',
    'u:local:1/turn/1'
  ])
})

it('does not give a message the id another message owns', () => {
  // The host rewrote its history: row 2 now sits at ordinal 0, where u:2 was drawn at ordinal 1.
  const drawn: TranscriptState = {
    items: [
      { kind: 'user', id: 'u:2', text: 'Same', ordinal: 0, rowId: 2 },
      { kind: 'user', id: 'u:3', text: 'Other', ordinal: 1, rowId: 3 }
    ]
  }
  const rows: TranscriptMessage[] = [
    { role: 'user', text: 'Same', row_id: 3 },
    { role: 'user', text: 'Other', row_id: 2 }
  ]
  expect(new Set(ids(repaint(drawn, snapshotOf(rows)))).size).toBe(2)
})

it('returns the same state, and the same items, when the snapshot matches what is drawn', () => {
  const drawn = drawnFrom(askRows)
  const state = repaint(drawn, snapshotOf(askRows))
  expect(state).toBe(drawn)

  // Once only one item changed, the rest are the drawn objects.
  const more: TranscriptMessage[] = [...askRows, { role: 'user', text: 'Again', row_id: 5 }]
  const next = repaint(drawn, snapshotOf(more))
  expect(next.items.slice(0, 2).every((item, index) => item === drawn.items[index])).toBe(true)
  expect(next.items).toHaveLength(3)
})

it('is stable: repainting what a repaint drew changes nothing, for a watched turn too', () => {
  const once = repaint(watched(), snapshotOf(askRows))
  expect(repaint(once, snapshotOf(askRows))).toBe(once)

  const running = repaint(
    { items: [] },
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'One' }, turnStartedAt: 1_700_000_100_000 })
  )
  expect(
    repaint(running, snapshotOf(runningRows, { running: true, inflight: { assistant: 'One' }, turnStartedAt: 1_700_000_100_000 }))
  ).toBe(running)
})

// ---- Notices ---------------------------------------------------------------------------------

const compacted = (id: string): NoticeItem => ({
  kind: 'notice',
  id,
  tone: 'info',
  text: 'Earlier messages were compacted.'
})

const compactionRows: TranscriptMessage[] = [
  { role: 'user', text: 'Hi', row_id: 1 },
  { role: 'assistant', text: 'Hello', row_id: 2 },
  { role: 'system', text: 'Summary', row_kind: 'compaction', row_id: 3 }
]

it('keeps a notice’s id across repaints, and does not double one the rows hold', () => {
  const first = repaint({ items: [] }, snapshotOf(compactionRows))
  expect(first.items.at(-1)).toEqual(compacted('notice:0'))
  const second = repaint(first, snapshotOf(compactionRows))
  expect(second).toBe(first)
})

it('keeps a notice the host’s error added where it was, with its id', () => {
  const warning: NoticeItem = { kind: 'notice', id: 'notice:0', tone: 'warning', text: 'The host failed.' }
  const drawn: TranscriptState = { items: [...drawnFrom(askRows).items, warning] }
  const state = repaint(drawn, snapshotOf(askRows))
  expect(state).toBe(drawn)

  // Rows that gained a compaction notice since: it is new to them and takes an id no drawn one has.
  const rows: TranscriptMessage[] = [
    ...askRows,
    { role: 'system', text: 'Summary', row_kind: 'compaction', row_id: 5 }
  ]
  const next = repaint(drawn, snapshotOf(rows))
  expect(next.items.map(item => (item.kind === 'notice' ? [item.id, item.text] : item.id))).toEqual([
    'u:1',
    'u:1/turn/0',
    ['notice:0', 'The host failed.'],
    ['notice:1', 'Earlier messages were compacted.']
  ])
  expect(next.items[2]).toBe(warning)
  // And the next repaint holds still.
  expect(repaint(next, snapshotOf(rows))).toBe(next)
})

it('keeps a live notice first when it was first, and last when what it followed is gone', () => {
  const first: NoticeItem = { kind: 'notice', id: 'notice:0', tone: 'warning', text: 'Xolo could not refresh this session.' }
  const last: NoticeItem = { kind: 'notice', id: 'notice:1', tone: 'warning', text: 'The host failed.' }
  const rows = askRows.slice(0, 2)
  const state = repaint({ items: [first, ...drawnFrom(askRows).items, last] }, snapshotOf(rows))
  expect(ids(state)).toEqual(['notice:0', 'u:1', 'u:1/turn/0', 'notice:1'])
})

it('gives a notice new to the rows an id no drawn notice has', () => {
  const drawn: TranscriptState = {
    items: [...drawnFrom(compactionRows).items, { kind: 'notice', id: 'notice:1', tone: 'warning', text: 'Live' }]
  }
  const rows: TranscriptMessage[] = [
    ...compactionRows,
    { role: 'system', text: 'Summary 2', row_kind: 'compaction', row_id: 4 }
  ]
  const state = repaint(drawn, snapshotOf(rows))
  const notices = state.items.filter((item): item is NoticeItem => item.kind === 'notice')
  // The live notice stays after the compaction it followed; the new one is later in the rows.
  expect(notices.map(notice => [notice.id, notice.tone])).toEqual([
    ['notice:0', 'info'],
    ['notice:1', 'warning'],
    ['notice:2', 'info']
  ])
  expect(new Set(ids(state)).size).toBe(state.items.length)
})

// ---- replayAfter -----------------------------------------------------------------------------

const delta = (text: string, offset: number, seq?: number): GatewayEvent =>
  frame('message.delta', { text, turn_id: 't1', segment: 0, offset }, seq)

it('applies the events after the snapshot’s sequence, once and in order', () => {
  const afterSnapshot = repaint(
    partway(),
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, two, ' }, lastSequence: 5 })
  )
  const state = replayAfter(
    afterSnapshot,
    [delta('One, ', 0, 3), delta('two, ', 5, 5), delta('three', 10, 6), delta(', four', 15, 7)],
    5,
    at
  )
  expect(turns(state)[0]!.parts).toMatchObject([{ text: 'One, two, three, four' }])
})

it('applies a replayed event only up to what the snapshot already holds', () => {
  const state = repaint(
    { items: [] },
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, two, ' }, lastSequence: 5 })
  )
  // The buffer holds one the snapshot's text already has and its own copy of a later one, twice.
  const next = replayAfter(state, [delta('two, ', 5, 5), delta('three', 10, 6), delta('three', 10, 6)], 5, at)
  expect(turns(next)[0]!.parts).toMatchObject([{ text: 'One, two, three' }])
})

it('applies every event when the snapshot has no sequence, and one with no seq', () => {
  const state = replayAfter(
    { items: [{ kind: 'user', id: 'u:1', text: 'Count', ordinal: 0, rowId: 1 }] },
    [frame('message.start', { turn_id: 't1' }, 1), delta('One', 0, 2), delta(', two', 3)],
    undefined,
    at
  )
  expect(turns(state)[0]!.parts).toMatchObject([{ text: 'One, two' }])

  const skipped = replayAfter(state, [delta('x', 8, 2)], 2, at)
  expect(skipped).toBe(state)
})

it('settles a turn the snapshot saw running with the completion it did not see', () => {
  const afterSnapshot = repaint(
    partway(),
    snapshotOf(runningRows, { running: true, inflight: { assistant: 'One, two' }, lastSequence: 4 })
  )
  const state = replayAfter(
    afterSnapshot,
    [frame('message.complete', { text: 'One, two, three', status: 'complete' }, 5)],
    4,
    at + 10
  )
  expect(turns(state)[0]).toMatchObject({
    state: 'complete',
    endedAt: at + 10,
    parts: [{ text: 'One, two, three', streaming: false }]
  })
  expect(state.openTurn).toBeUndefined()
})
