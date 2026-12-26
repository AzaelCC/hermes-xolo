import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import { expect, it } from 'vitest'
import { addNotice, applyEvent, dropNotice } from './events'
import type { TranscriptState, TurnItem } from './model'

const at = 1_700_000_000_000

/** A gateway frame; payloads are built as the host sends them, malformed ones included. */
const frame = (type: GatewayEvent['type'], payload?: unknown): GatewayEvent => ({
  type,
  payload: payload as GatewayEvent['payload']
})

const empty: TranscriptState = { items: [] }

/** A session whose first message is already drawn: a live turn is named after it (§3.3). */
const afterUser: TranscriptState = {
  items: [{ kind: 'user', id: 'u:7', text: 'Please', ordinal: 0, rowId: 7 }]
}

const start = (turnId = 't1'): GatewayEvent => frame('message.start', { turn_id: turnId })

const delta = (
  text: string | null,
  fields: { segment?: number; offset?: number; turn_id?: string } = {}
): GatewayEvent => frame('message.delta', { text, turn_id: 't1', ...fields })

const apply = (state: TranscriptState, event: GatewayEvent, now = at): TranscriptState =>
  applyEvent(state, event, now)

/** The last turn in the state, which every test below is about. */
function lastTurn(state: TranscriptState): TurnItem {
  for (let index = state.items.length - 1; index >= 0; index--) {
    const item = state.items[index]
    if (item?.kind === 'turn') return item
  }
  throw new Error('no turn in the transcript')
}

/** The kinds of a list's items or parts, for asserting the host's order. */
const kinds = (part: { readonly kind: string }): string => part.kind

it('opens a running turn with its place in the items, its time and its turn id', () => {
  expect(apply(empty, start('t1'))).toEqual({
    items: [
      { kind: 'turn', id: 'start/turn/0', turnId: 't1', state: 'running', parts: [], rowIds: [], startedAt: at }
    ],
    openTurn: { id: 'start/turn/0', turnId: 't1', textParts: 0, reasoningParts: 0 }
  })
})

it('changes nothing for a duplicate message.start', () => {
  const state = apply(empty, start('t1'))
  expect(apply(state, start('t1'))).toBe(state)
})

it('names a live turn after the user message it follows, and numbers the next one', () => {
  const first = apply(afterUser, start('t1'))
  expect(first.items.map(kinds)).toEqual(['user', 'turn'])
  expect(lastTurn(first).id).toBe('u:7/turn/0')

  const second = apply(first, start('t2'))
  expect(second.items.map(kinds)).toEqual(['user', 'turn', 'turn'])
  expect(lastTurn(second).id).toBe('u:7/turn/1')
})

it('gives a new turn an id no replaced item holds (§7.3)', () => {
  // A retry of u:2 while its answer is in flight: everything after u:1 was re-keyed.
  const replaced: TranscriptState = {
    items: [
      { kind: 'user', id: 'u:1', text: 'First', ordinal: 0, rowId: 1 },
      { kind: 'turn', id: 'replaced:u:1/turn/0', state: 'complete', parts: [], rowIds: [] },
      { kind: 'user', id: 'replaced:u:2', text: 'Second', ordinal: 1, rowId: 2 },
      { kind: 'turn', id: 'replaced:u:2/turn/0', state: 'complete', parts: [], rowIds: [] }
    ]
  }

  expect(lastTurn(apply(replaced, start('t9'))).id).toBe('u:1/turn/0')
})

it('appends message.delta text, dropping a chunk the turn already holds', () => {
  const started = apply(empty, start())
  const held = apply(started, delta('Hel', { segment: 0, offset: 0 }))

  expect(lastTurn(held).parts).toEqual([
    { kind: 'text', id: 'start/turn/0/text/0', segment: 0, text: 'Hel', streaming: true }
  ])
  expect(apply(held, delta('Hel', { segment: 0, offset: 0 }))).toBe(held)
  expect(lastTurn(apply(held, delta('lo', { segment: 0, offset: 3 }))).parts[0]).toMatchObject({
    text: 'Hello'
  })
})

it('trims the part of a chunk that overlaps what the turn holds', () => {
  const started = apply(empty, start())
  const held = apply(started, delta('Hel', { segment: 0, offset: 0 }))
  const next = apply(held, delta('llo', { segment: 0, offset: 2 }))

  expect(lastTurn(next).parts[0]).toMatchObject({ text: 'Hello' })
})

it('drops an out-of-order message.delta for a segment already passed', () => {
  const started = apply(empty, start())
  const first = apply(started, delta('One', { segment: 0, offset: 0 }))
  const sealed = apply(first, frame('message.interim', { text: 'One', already_streamed: true, segment: 0 }))
  const second = apply(sealed, delta('Two', { segment: 1, offset: 0 }))

  expect(apply(second, delta('Late', { segment: 0, offset: 3 }))).toBe(second)
})

it('drops a message.delta that names another turn', () => {
  const started = apply(empty, start('t1'))
  expect(apply(started, frame('message.delta', { text: 'Hi', turn_id: 't2', segment: 0, offset: 0 }))).toBe(
    started
  )
})

it('starts a new text part after a tool row, in the host’s order (R33)', () => {
  const started = apply(empty, start())
  const first = apply(started, delta('Checking', { segment: 0, offset: 0 }))
  const withTool = apply(first, frame('tool.start', { tool_id: 'call_1', name: 'terminal' }))
  const second = apply(withTool, delta('Done', { segment: 0, offset: 8 }))

  expect(lastTurn(second).parts.map(kinds)).toEqual(['text', 'tool', 'text'])
  expect(lastTurn(second).parts[0]).toMatchObject({ text: 'Checking', streaming: false })
  expect(lastTurn(second).parts[2]).toMatchObject({
    kind: 'text',
    id: 'start/turn/0/text/1',
    segment: 0,
    text: 'Done',
    streaming: true
  })
})

it('starts a new text part after message.interim, even in the same segment (R33)', () => {
  const started = apply(empty, start())
  const first = apply(started, delta('Let me look', { segment: 0, offset: 0 }))
  const interim = apply(
    first,
    frame('message.interim', { text: 'Let me look', already_streamed: true, segment: 0 })
  )
  // A duplicate interim changes nothing.
  expect(
    apply(interim, frame('message.interim', { text: 'Let me look', already_streamed: true, segment: 0 }))
  ).toBe(interim)
  const second = apply(interim, delta('Found it', { segment: 0, offset: 11 }))

  expect(lastTurn(second).parts.map(kinds)).toEqual(['text', 'text'])
  expect(lastTurn(second).parts[0]).toMatchObject({ text: 'Let me look', streaming: false })
  expect(lastTurn(second).parts[1]).toMatchObject({ text: 'Found it', segment: 0, streaming: true })
})

it('appends reasoning deltas to one part, before the turn’s text (R32)', () => {
  const started = apply(empty, start())
  const thinking = apply(started, frame('reasoning.delta', { text: 'Look at ' }))
  const more = apply(thinking, frame('thinking.delta', { text: 'the file' }))
  const text = apply(more, delta('Here', { segment: 0, offset: 0 }))

  expect(lastTurn(more).parts).toEqual([
    { kind: 'reasoning', id: 'start/turn/0/reasoning/0', text: 'Look at the file', streaming: true, startedAt: at }
  ])
  expect(lastTurn(text).parts.map(kinds)).toEqual(['reasoning', 'text'])
  // The Thinking block folds when the reply starts, and keeps its own length (§6.10).
  expect(lastTurn(text).parts[0]).toMatchObject({ streaming: false, endedAt: at })
})

it('closes the thinking when a tool row follows it', () => {
  const started = apply(empty, start())
  const thinking = apply(started, frame('reasoning.delta', { text: 'Look' }))
  const withTool = apply(thinking, frame('tool.start', { tool_id: 'call_1', name: 'terminal' }))

  expect(lastTurn(withTool).parts[0]).toMatchObject({ streaming: false, endedAt: at })
})

it('sets reasoning.available as the turn’s reasoning when no delta streamed it', () => {
  const started = apply(empty, start())
  const state = apply(started, frame('reasoning.available', { text: 'I thought about it' }))

  expect(lastTurn(state).parts).toEqual([
    { kind: 'reasoning', id: 'start/turn/0/reasoning/0', text: 'I thought about it', streaming: false }
  ])
  // A delta already drew it: the later whole text changes nothing.
  expect(apply(state, frame('reasoning.available', { text: 'Again' }))).toBe(state)
})

it('adds a tool.start at the end of the turn, and updates a replayed one', () => {
  const started = apply(empty, start())
  const added = apply(
    started,
    frame('tool.start', { tool_id: 'call_1', name: 'read_file', context: 'a.ts', args: { path: 'a.ts' } })
  )

  expect(lastTurn(added).parts).toEqual([
    {
      kind: 'tool',
      id: 'tool:call_1',
      name: 'read_file',
      toolKind: 'read',
      context: 'a.ts',
      args: { path: 'a.ts' },
      state: 'running',
      startedAt: at
    }
  ])
  // A replayed start with the same fields changes nothing.
  expect(
    apply(added, frame('tool.start', { tool_id: 'call_1', name: 'read_file', context: 'a.ts', args: { path: 'a.ts' } }))
  ).toBe(added)
  expect(
    lastTurn(apply(added, frame('tool.start', { tool_id: 'call_1', name: 'read_file', context: 'b.ts' }))).parts[0]
  ).toMatchObject({ context: 'b.ts', args: { path: 'a.ts' }, state: 'running' })
})

it('sets a tool.progress message and percent, and changes nothing for a repeat', () => {
  const started = apply(empty, start())
  const withTool = apply(started, frame('tool.start', { tool_id: 'call_1', name: 'terminal' }))
  const progressed = apply(
    withTool,
    frame('tool.progress', { tool_id: 'call_1', name: 'terminal', progress: 1, total: 4, message: 'Running' })
  )

  expect((lastTurn(progressed).parts[0] as { progress?: unknown }).progress).toEqual({
    message: 'Running',
    percent: 25
  })
  expect(
    apply(
      progressed,
      frame('tool.progress', { tool_id: 'call_1', name: 'terminal', progress: 1, total: 4, message: 'Running' })
    )
  ).toBe(progressed)
})

it('completes a tool call with its summary, output, diff, image and duration', () => {
  const started = apply(empty, start())
  const withTool = apply(started, frame('tool.start', { tool_id: 'call_1', name: 'terminal' }))
  const done = apply(
    withTool,
    frame('tool.complete', {
      tool_id: 'call_1',
      name: 'terminal',
      summary: 'Ran the tests',
      result_text: 'all green',
      inline_diff: '-old\n+new',
      image_path: '/tmp/shot.png',
      duration_s: 1.5
    })
  )

  expect(lastTurn(done).parts[0]).toMatchObject({
    kind: 'tool',
    id: 'tool:call_1',
    state: 'done',
    summary: 'Ran the tests',
    output: 'all green',
    diff: '-old\n+new',
    imagePath: '/tmp/shot.png',
    durationS: 1.5
  })
})

it('fails a tool.complete that carries a non-empty error, as Hermes Desktop reads it', () => {
  const started = apply(empty, start())
  const withTool = apply(started, frame('tool.start', { tool_id: 'call_1', name: 'terminal' }))
  const failed = apply(
    withTool,
    frame('tool.complete', { tool_id: 'call_1', name: 'terminal', summary: 'exit 1', error: 'exit code 1' })
  )
  const emptyError = apply(
    withTool,
    frame('tool.complete', { tool_id: 'call_1', name: 'terminal', summary: 'ok', error: '' })
  )

  expect(lastTurn(failed).parts[0]).toMatchObject({ state: 'failed' })
  expect(lastTurn(emptyError).parts[0]).toMatchObject({ state: 'done' })
})

it('draws a tool.complete that arrives before its tool.start', () => {
  const started = apply(empty, start())
  const done = apply(started, frame('tool.complete', { tool_id: 'call_9', name: 'search_files', summary: '3 hits' }))

  expect(lastTurn(done).parts).toEqual([
    {
      kind: 'tool',
      id: 'tool:call_9',
      name: 'search_files',
      toolKind: 'search',
      summary: '3 hits',
      state: 'done'
    }
  ])
})

it('puts subagent events on the running delegation call’s task (R31)', () => {
  const started = apply(empty, start())
  const withDelegate = apply(started, frame('tool.start', { tool_id: 'call_d', name: 'delegate_task' }))
  const running = apply(
    withDelegate,
    frame('subagent.start', {
      goal: 'Read the tests',
      task_index: 0,
      task_count: 2,
      subagent_id: 'sub_1',
      status: 'running',
      tool_preview: 'Searching'
    })
  )
  const completed = apply(
    running,
    frame('subagent.complete', {
      goal: 'Read the tests',
      task_index: 0,
      task_count: 2,
      subagent_id: 'sub_1',
      status: 'completed',
      summary: '5 files',
      duration_seconds: 3.2
    })
  )

  expect((lastTurn(running).parts[0] as { tasks?: unknown }).tasks).toEqual([
    { key: 'sub_1', goal: 'Read the tests', status: 'running', now: 'Searching', startedAt: at }
  ])
  expect((lastTurn(completed).parts[0] as { tasks?: unknown }).tasks).toEqual([
    { key: 'sub_1', goal: 'Read the tests', status: 'completed', summary: '5 files', startedAt: at, durationS: 3.2 }
  ])
})

it('puts a subagent event on the latest running part when no delegation is running', () => {
  const started = apply(empty, start())
  const withTool = apply(started, frame('tool.start', { tool_id: 'call_1', name: 'terminal' }))
  const state = apply(
    withTool,
    frame('subagent.progress', { goal: 'Work', task_index: 1, task_count: 2, status: 'running', text: 'Halfway' })
  )

  expect((lastTurn(state).parts[0] as { tasks?: unknown }).tasks).toEqual([
    { key: '1/2', goal: 'Work', status: 'running', now: 'Halfway', startedAt: at }
  ])
})

it('completes a subagent.complete that names no outcome', () => {
  const started = apply(empty, start())
  const withTool = apply(started, frame('tool.start', { tool_id: 'call_1', name: 'delegate_task' }))
  const running = apply(
    withTool,
    frame('subagent.start', {
      goal: 'Work',
      task_index: 0,
      task_count: 1,
      subagent_id: 'sub_1',
      status: 'running',
      tool_preview: 'Reading'
    })
  )
  const done = apply(
    running,
    frame('subagent.complete', { goal: 'Work', task_index: 0, task_count: 1, subagent_id: 'sub_1', summary: '4 files' })
  )

  expect((lastTurn(done).parts[0] as { tasks?: unknown }).tasks).toEqual([
    { key: 'sub_1', goal: 'Work', status: 'completed', summary: '4 files', startedAt: at }
  ])
})

it('takes a child’s tool call and thinking as the task’s current activity', () => {
  const started = apply(empty, start())
  const withTool = apply(started, frame('tool.start', { tool_id: 'call_1', name: 'delegate_task' }))
  const working = apply(
    withTool,
    frame('subagent.tool', {
      goal: 'Work',
      task_index: 0,
      task_count: 1,
      status: 'running',
      tool_name: 'read_file',
      tool_preview: 'a.ts'
    })
  )
  const thinking = apply(
    working,
    frame('subagent.thinking', { goal: 'Work', task_index: 0, task_count: 1, status: 'running', text: 'Hmm' })
  )

  expect((lastTurn(working).parts[0] as { tasks?: unknown }).tasks).toMatchObject([{ now: 'a.ts' }])
  expect((lastTurn(thinking).parts[0] as { tasks?: unknown }).tasks).toMatchObject([{ now: 'Hmm' }])
})

it('sets the turn’s status line', () => {
  const started = apply(empty, start())
  const state = apply(started, frame('status.update', { kind: 'compacting', text: 'Compacting' }))

  expect(lastTurn(state).status).toEqual({ kind: 'compacting', text: 'Compacting' })
  expect(apply(state, frame('status.update', { kind: 'compacting', text: 'Compacting' }))).toBe(state)
})

it('completes a turn: the host’s text replaces the reply and open parts close', () => {
  const started = apply(empty, start())
  const streamed = apply(started, delta('Hel', { segment: 0, offset: 0 }))
  const done = apply(streamed, frame('message.complete', { text: 'Hello there', status: 'complete' }))

  expect(done.openTurn).toBeUndefined()
  expect(lastTurn(done)).toMatchObject({ state: 'complete', endedAt: at })
  expect(lastTurn(done).parts).toEqual([
    { kind: 'text', id: 'start/turn/0/text/0', segment: 0, text: 'Hello there', streaming: false }
  ])
})

it('keeps earlier text between tool rows when the completion carries the last reply', () => {
  const started = apply(empty, start())
  const first = apply(started, delta('Looking', { segment: 0, offset: 0 }))
  const withTool = apply(first, frame('tool.start', { tool_id: 'call_1', name: 'terminal' }))
  const second = apply(withTool, delta('Found', { segment: 0, offset: 7 }))
  const done = apply(second, frame('message.complete', { text: 'Found it', status: 'complete' }))

  expect(lastTurn(done).parts.map(kinds)).toEqual(['text', 'tool', 'text'])
  expect(lastTurn(done).parts[0]).toMatchObject({ text: 'Looking' })
  expect(lastTurn(done).parts[2]).toMatchObject({ text: 'Found it', streaming: false })
})

it('fails a turn whose message.complete carries status error (§4.3)', () => {
  const started = apply(empty, start())
  const done = apply(
    started,
    frame('message.complete', {
      status: 'error',
      error: 'The provider is down',
      error_surface: { layer: 'provider', code: 'unavailable', retryable: true }
    })
  )

  expect(lastTurn(done)).toMatchObject({
    state: 'failed',
    error: { message: 'The provider is down', retryable: true }
  })
})

it('falls back to failure_reason for a failed turn’s message', () => {
  const started = apply(empty, start())
  const done = apply(started, frame('message.complete', { status: 'error', failure_reason: 'rate_limited' }))

  expect(lastTurn(done).error).toEqual({ message: 'rate_limited' })
})

it('does not fail a turn whose text merely mentions an error', () => {
  const started = apply(empty, start())
  const done = apply(
    started,
    frame('message.complete', { status: 'complete', text: 'The tool returned an error: timeout' })
  )

  expect(lastTurn(done).state).toBe('complete')
  expect(lastTurn(done)).not.toHaveProperty('error')
})

it('marks a turn interrupted', () => {
  const started = apply(empty, start())
  const done = apply(started, frame('message.complete', { status: 'interrupted' }))

  expect(lastTurn(done).state).toBe('interrupted')
})

it('closes a turn a lost message.complete left open when the next one starts', () => {
  const started = apply(empty, start('t1'))
  const streamed = apply(started, delta('Half a reply', { segment: 0, offset: 0 }))
  const next = apply(streamed, start('t2'))

  expect(next.items.map(kinds)).toEqual(['turn', 'turn'])
  expect(next.items[0]).toMatchObject({ id: 'start/turn/0', state: 'complete', endedAt: at })
  expect((next.items[0] as TurnItem).parts[0]).toMatchObject({ text: 'Half a reply', streaming: false })
  expect(next.items[1]).toMatchObject({ id: 'start/turn/1', state: 'running', turnId: 't2' })
})

it('adds a plugin card where it arrived, and changes nothing for a repeated one', () => {
  const card = { plugin_id: 'notes', card_id: 'c1', text: 'A note from the plugin' }
  const state = apply(empty, frame('plugin.card', card))

  expect(state.items).toEqual([
    {
      kind: 'pluginCard',
      id: 'card:c1',
      pluginId: 'notes',
      cardId: 'c1',
      text: 'A note from the plugin',
      at
    }
  ])
  expect(apply(state, frame('plugin.card', card))).toBe(state)
})

it('adds a warning notice for an error outside a turn', () => {
  const state = apply(empty, frame('error', { message: 'The agent could not start' }))

  expect(state.items).toEqual([
    { kind: 'notice', id: 'notice:0', tone: 'warning', text: 'The agent could not start' }
  ])
  expect(state.openTurn).toBeUndefined()
})

it('changes nothing for an error while a turn is open, or a replay gap', () => {
  const started = apply(empty, start())
  expect(apply(started, frame('error', { message: 'minor' }))).toBe(started)
  expect(apply(started, frame('session.replay_gap', { latest_seq: 4 }))).toBe(started)
})

it('shares every item a delta does not touch', () => {
  const afterFirstTurn = apply(afterUser, start('t1'))
  const firstClosed = apply(afterFirstTurn, frame('message.complete', { status: 'complete' }))
  const running = apply(firstClosed, start('t2'))
  const streamed = apply(running, frame('message.delta', { text: 'Hi', turn_id: 't2', segment: 0, offset: 0 }))

  expect(streamed).not.toBe(running)
  expect(streamed.items[0]).toBe(running.items[0])
  expect(streamed.items[1]).toBe(running.items[1])
  expect(streamed.items[2]).not.toBe(running.items[2])
})

// A repaint adds the host's text without its segment boundaries and marks the open turn `guessed`
// (design 0005 §4.4); the first delta says where the boundary is.

/** A running turn whose last text part holds what a snapshot said, and the guess open. */
const guessed = (text: string, ...rest: TurnItem['parts']): TranscriptState => ({
  items: [
    { kind: 'user', id: 'u:7', text: 'Please', ordinal: 0, rowId: 7 },
    {
      kind: 'turn',
      id: 'u:7/turn/0',
      turnId: 't1',
      state: 'running',
      rowIds: [],
      parts: [{ kind: 'text', id: 'u:7/turn/0/text/0', segment: 0, text, streaming: true }, ...rest]
    }
  ],
  openTurn: { id: 'u:7/turn/0', turnId: 't1', textParts: 1, reasoningParts: 0, segment: 0, guessed: true }
})

const textsOf = (state: TranscriptState): string[] =>
  lastTurn(state).parts.flatMap(part => (part.kind === 'text' ? [part.text] : []))

it('splits the snapshot’s text where the first delta’s offset says its segment began', () => {
  const state = apply(guessed('Checking. Two files'), delta(' here.', { segment: 1, offset: 9 }))

  expect(lastTurn(state).parts).toEqual([
    { kind: 'text', id: 'u:7/turn/0/text/0', segment: 0, text: 'Checking. ', streaming: false },
    { kind: 'text', id: 'u:7/turn/0/text/1', segment: 1, text: 'Two files here.', streaming: true }
  ])
  expect(state.openTurn).toEqual({
    id: 'u:7/turn/0',
    turnId: 't1',
    textParts: 2,
    reasoningParts: 0,
    segment: 1,
    sealed: false
  })
})

it('relabels the part when the first delta has no offset, or names an offset beyond what is held', () => {
  const unstamped = apply(guessed('One two'), frame('message.delta', { text: '!', turn_id: 't1', segment: 2 }))
  expect(lastTurn(unstamped).parts).toMatchObject([{ segment: 2, text: 'One two!' }])
  expect(unstamped.openTurn!.guessed).toBeUndefined()

  // The host is further into the segment than the client holds: a gap, appended as it is (§4.2).
  const gap = apply(guessed('ab'), delta('ef', { segment: 1, offset: 4 }))
  expect(lastTurn(gap).parts).toMatchObject([{ segment: 1, text: 'abef' }])
})

it('starts a new part for a delta that opens a segment, and keeps the text before it whole', () => {
  const state = apply(guessed('One, two'), delta('Next', { segment: 1, offset: 0 }))
  expect(textsOf(state)).toEqual(['One, two', 'Next'])
  expect(state.openTurn).toMatchObject({ textParts: 2, segment: 1 })
})

it('keeps the text before the reply when a completion settles a part that spans segments', () => {
  const done = apply(guessed('Checking. Two files.'), frame('message.complete', { text: 'Two files.', status: 'complete' }))
  expect(lastTurn(done).parts).toEqual([
    { kind: 'text', id: 'u:7/turn/0/text/0', segment: 0, text: 'Checking. ', streaming: false },
    { kind: 'text', id: 'u:7/turn/0/text/1', segment: 1, text: 'Two files.', streaming: false }
  ])
  expect(done.openTurn).toBeUndefined()

  // With no guess open, the completion is the whole last reply and replaces the part (§4.2).
  const plain: TranscriptState = { ...guessed('Checking. Two files.'), openTurn: { id: 'u:7/turn/0', turnId: 't1', textParts: 1, reasoningParts: 0 } }
  expect(textsOf(apply(plain, frame('message.complete', { text: 'Two files.', status: 'complete' })))).toEqual(['Two files.'])
})

it('ends the guess at a delta that follows a call, and at an interim', () => {
  const tool: TurnItem['parts'][number] = {
    kind: 'tool',
    id: 'tool:c1',
    name: 'terminal',
    toolKind: 'run',
    state: 'done'
  }
  const afterCall = apply(guessed('One, ', tool), delta('two', { segment: 1, offset: 0 }))
  expect(textsOf(afterCall)).toEqual(['One, ', 'two'])
  expect(afterCall.openTurn!.guessed).toBeUndefined()

  const sealed = apply(guessed('One, '), frame('message.interim', { turn_id: 't1', segment: 0 }))
  expect(sealed.openTurn!.guessed).toBeUndefined()
  expect(sealed.openTurn!.sealed).toBe(true)
})

it('adds the store’s own notices, keeping their ids, and drops them by text', () => {
  const added = addNotice(empty, 'warning', 'Xolo could not refresh this session.')
  expect(added.items).toEqual([
    { kind: 'notice', id: 'notice:0', tone: 'warning', text: 'Xolo could not refresh this session.' }
  ])
  const second = addNotice(added, 'info', 'Earlier messages were compacted.')
  expect(second.items.map(item => item.id)).toEqual(['notice:0', 'notice:1'])

  expect(dropNotice(second, 'Another notice.')).toBe(second)
  expect(dropNotice(second, 'Xolo could not refresh this session.').items).toEqual([
    { kind: 'notice', id: 'notice:1', tone: 'info', text: 'Earlier messages were compacted.' }
  ])
})

it('keeps the time a task was first seen running, and gives a queued task none', () => {
  const withTool = apply(apply(empty, start()), frame('tool.start', { tool_id: 'call_1', name: 'delegate_task' }))
  const task = (status: string) =>
    frame('subagent.progress', { goal: 'Work', subagent_id: 'sub_1', status })
  const queued = applyEvent(withTool, task('queued'), at)
  const running = applyEvent(queued, task('running'), at + 5_000)
  const later = applyEvent(running, task('running'), at + 9_000)

  expect(lastTurn(queued).parts[0]).toMatchObject({ tasks: [{ status: 'queued' }] })
  expect(lastTurn(queued).parts[0]).not.toHaveProperty(['tasks', 0, 'startedAt'])
  expect(lastTurn(later).parts[0]).toMatchObject({ tasks: [{ startedAt: at + 5_000 }] })
})
