import type { TranscriptMessage } from '@xolo/hermes-client/gateway'
import { expect, it } from 'vitest'
import { itemsFromHistory } from './history'

const atStart = { firstOrdinal: 0 }

it('builds a user item from a stored row, with its row id, ordinal and time', () => {
  expect(
    itemsFromHistory(
      [{ role: 'user', text: 'Hello', row_id: 7, timestamp: 1_700_000_000.5 }],
      atStart
    )
  ).toEqual([
    { kind: 'user', id: 'u:7', text: 'Hello', rowId: 7, ordinal: 0, at: 1_700_000_000_500 }
  ])
})

it('puts an assistant row’s reasoning before its text, in one turn', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Please', row_id: 1 },
      { role: 'assistant', text: 'Answer', reasoning: 'Think', row_id: 2 }
    ],
    atStart
  )

  expect(items).toEqual([
    { kind: 'user', id: 'u:1', text: 'Please', rowId: 1, ordinal: 0 },
    {
      kind: 'turn',
      id: 'u:1/turn/0',
      state: 'complete',
      rowIds: [2],
      parts: [
        { kind: 'reasoning', id: 'u:1/turn/0/reasoning/0', text: 'Think', streaming: false },
        { kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'Answer', streaming: false }
      ]
    }
  ])
})

it('continues one turn across assistant rows, one text segment each', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Please', row_id: 1 },
      { role: 'assistant', text: 'First', row_id: 2 },
      { role: 'assistant', text: 'Second', reasoning: 'Why', row_id: 3 }
    ],
    atStart
  )

  expect(items[1]).toMatchObject({
    kind: 'turn',
    id: 'u:1/turn/0',
    rowIds: [2, 3],
    parts: [
      { kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'First' },
      { kind: 'reasoning', id: 'u:1/turn/0/reasoning/0', text: 'Why' },
      { kind: 'text', id: 'u:1/turn/0/text/1', segment: 1, text: 'Second' }
    ]
  })
})

it('makes a stored tool row a done part with context, args and labels, and no output', () => {
  const inlineDiff = '-old line\n+new line'
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Read it', row_id: 1 },
      {
        role: 'tool',
        name: 'read_file',
        tool_call_id: 'call_1',
        context: 'package.json',
        args: { path: 'package.json' },
        labels: [
          {
            kind: 'tool',
            app: 'files',
            action: 'read',
            emoji: '📖',
            text: 'Read package.json',
            name: 'read_file'
          }
        ],
        display_metadata: { tool_result_metadata: { inline_diff: inlineDiff } },
        row_id: 2
      }
    ],
    atStart
  )

  expect(items[1]).toEqual({
    kind: 'turn',
    id: 'u:1/turn/0',
    state: 'complete',
    rowIds: [2],
    parts: [
      {
        kind: 'tool',
        id: 'tool:call_1',
        name: 'read_file',
        toolKind: 'read',
        context: 'package.json',
        args: { path: 'package.json' },
        label: 'Read package.json',
        diff: inlineDiff,
        state: 'done'
      }
    ]
  })
  expect(items[1]).not.toHaveProperty('parts.0.output')
})

it('starts a turn for a tool row when the call-making assistant row was not projected', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Run it', row_id: 1 },
      { role: 'tool', name: 'terminal', tool_call_id: 'call_2', context: 'ls', row_id: 2 }
    ],
    atStart
  )

  expect(items).toHaveLength(2)
  expect(items[1]).toMatchObject({
    kind: 'turn',
    id: 'u:1/turn/0',
    parts: [{ kind: 'tool', id: 'tool:call_2', toolKind: 'run', state: 'done' }]
  })
})

it('marks the current turn failed from a stored failed_turn row', () => {
  const notice = 'This turn did not complete. Some actions may already have run; verify their effects before resending.'
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Do it', row_id: 1 },
      { role: 'assistant', text: 'Working', row_id: 2 },
      {
        role: 'assistant',
        text: notice,
        display_kind: 'failed_turn',
        display_metadata: { error: 'Connection error.', error_surface: { retryable: true } },
        row_id: 3
      }
    ],
    atStart
  )

  expect(items[1]).toEqual({
    kind: 'turn',
    id: 'u:1/turn/0',
    state: 'failed',
    rowIds: [2, 3],
    parts: [{ kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'Working', streaming: false }],
    error: { message: notice, retryable: true }
  })
})

it('starts the failed turn a failed_turn row closes when nothing else is above it', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Do it', row_id: 1 },
      { role: 'assistant', text: 'Your request was not processed.', display_kind: 'failed_turn', row_id: 2 }
    ],
    atStart
  )

  expect(items[1]).toEqual({
    kind: 'turn',
    id: 'u:1/turn/0',
    state: 'failed',
    rowIds: [2],
    parts: [],
    error: { message: 'Your request was not processed.' }
  })
})

it('makes a plugin card its own item, not part of a turn', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Build it', row_id: 1 },
      { role: 'assistant', text: 'Building', row_id: 2 },
      {
        role: 'assistant',
        text: '[ci posted a card 0123456789abcdef]',
        display_kind: 'plugin_card',
        display_metadata: {
          display_text: 'The build is green.',
          plugin_card: { plugin_id: 'ci', card_id: 'card-1' }
        },
        row_id: 3,
        timestamp: 300
      }
    ],
    atStart
  )

  expect(items[2]).toEqual({
    kind: 'pluginCard',
    id: 'card:card-1',
    pluginId: 'ci',
    cardId: 'card-1',
    text: 'The build is green.',
    at: 300_000
  })
  expect(items[1]).toMatchObject({
    parts: [{ kind: 'text', segment: 0, text: 'Building' }],
    rowIds: [2]
  })
})

it('makes each compaction handoff a notice', () => {
  const items = itemsFromHistory(
    [
      { role: 'system', text: 'A summary.', row_kind: 'compaction', row_id: 1 },
      { role: 'user', text: 'Next', row_id: 2 },
      { role: 'system', text: 'Another summary.', row_kind: 'compaction', row_id: 3 }
    ],
    atStart
  )

  expect(items.map(item => item.kind)).toEqual(['notice', 'user', 'notice'])
  expect(items[0]).toEqual({
    kind: 'notice',
    id: 'notice:0',
    tone: 'info',
    text: 'Earlier messages were compacted.'
  })
  expect(items[2]).toEqual({
    kind: 'notice',
    id: 'notice:1',
    tone: 'info',
    text: 'Earlier messages were compacted.'
  })
})

it('skips an unknown role and a malformed row without throwing', () => {
  const rows = [
    null,
    'junk',
    { role: 'system', text: 'Not a compaction handoff' },
    { role: 'assistant' },
    { role: 'tool', name: 'read_file', args: { path: 'x' } },
    { role: 'user' }
  ] as unknown as TranscriptMessage[]

  expect(() => itemsFromHistory(rows, atStart)).not.toThrow()
  expect(itemsFromHistory(rows, atStart)).toEqual([])
})

it('names an automation turn after the last real user message', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Do the thing', row_id: 10 },
      { role: 'assistant', text: 'On it', row_id: 11 },
      {
        role: 'user',
        text: '2 background agents finished',
        display_kind: 'async_delegation_complete',
        display_metadata: { display_text: '2 background agents finished' },
        row_id: 12
      },
      { role: 'assistant', text: 'Both are done', row_id: 13 }
    ],
    atStart
  )

  expect(items).toEqual([
    { kind: 'user', id: 'u:10', text: 'Do the thing', rowId: 10, ordinal: 0 },
    {
      kind: 'turn',
      id: 'u:10/turn/0',
      state: 'complete',
      rowIds: [11],
      parts: [{ kind: 'text', id: 'u:10/turn/0/text/0', segment: 0, text: 'On it', streaming: false }]
    },
    {
      kind: 'notice',
      id: 'notice:0',
      tone: 'info',
      text: '2 background agents finished'
    },
    {
      kind: 'turn',
      id: 'u:10/turn/1',
      state: 'complete',
      rowIds: [13],
      parts: [
        { kind: 'text', id: 'u:10/turn/1/text/0', segment: 0, text: 'Both are done', streaming: false }
      ]
    }
  ])
})

it('keeps synthetic user rows out of the user ordinals', () => {
  const refused =
    'This message was refused by the model’s safety filter — try a different query.'
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'First', row_id: 1 },
      {
        role: 'user',
        text: 'A refused message',
        display_kind: 'content_refused',
        display_metadata: { content_refused: { notice: refused } },
        row_id: 2
      },
      { role: 'user', text: 'Second', row_id: 3 },
      // A user-role kind this build has not met: synthetic, so it takes no ordinal.
      { role: 'user', text: '[System: a pivot]', display_kind: 'a_future_kind', row_id: 4 },
      { role: 'user', text: 'Third', row_id: 5 }
    ],
    atStart
  )

  expect(items.filter(item => item.kind === 'user')).toEqual([
    { kind: 'user', id: 'u:1', text: 'First', rowId: 1, ordinal: 0 },
    { kind: 'user', id: 'u:3', text: 'Second', rowId: 3, ordinal: 1 },
    { kind: 'user', id: 'u:5', text: 'Third', rowId: 5, ordinal: 2 }
  ])
  expect(items[1]).toEqual({ kind: 'notice', id: 'notice:0', tone: 'info', text: refused })
})

it('falls back to fixed copy for a refused message with no notice', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'First', row_id: 1 },
      { role: 'user', text: 'A refused message', display_kind: 'content_refused', row_id: 2 },
      { role: 'user', text: 'Second', row_id: 3 }
    ],
    atStart
  )

  expect(items[1]).toEqual({
    kind: 'notice',
    id: 'notice:0',
    tone: 'info',
    text: "A message was refused by the model's safety filter."
  })
  expect(items[2]).toMatchObject({ kind: 'user', id: 'u:3', ordinal: 1 })
})

it('uses fixed copy for an automation notice without display_text', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Prompt', row_id: 1 },
      { role: 'assistant', text: 'On it', row_id: 2 },
      {
        role: 'user',
        text: '[IMPORTANT: model-facing scaffolding]',
        display_kind: 'process_complete',
        row_id: 3
      },
      { role: 'assistant', text: 'Automation reply', row_id: 4 }
    ],
    atStart
  )

  expect(items[2]).toEqual({
    kind: 'notice',
    id: 'notice:0',
    tone: 'info',
    text: 'Background process finished.'
  })
  expect(items[3]).toMatchObject({ kind: 'turn', id: 'u:1/turn/1' })
})

it('ends the open turn at a hidden row', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Prompt', row_id: 1 },
      { role: 'assistant', text: 'First', row_id: 2 },
      { role: 'user', text: '[System: wake]', display_kind: 'hidden', row_id: 3 },
      { role: 'assistant', text: 'Second', row_id: 4 }
    ],
    atStart
  )

  expect(items[1]).toMatchObject({
    kind: 'turn',
    id: 'u:1/turn/0',
    parts: [{ kind: 'text', text: 'First' }]
  })
  expect(items[2]).toMatchObject({
    kind: 'turn',
    id: 'u:1/turn/1',
    parts: [{ kind: 'text', text: 'Second' }]
  })
})

it('reads a reasoning_content sidecar when reasoning is absent', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Please', row_id: 1 },
      { role: 'assistant', text: 'Answer', reasoning_content: 'Thinking', row_id: 2 }
    ],
    atStart
  )

  expect(items[1]).toMatchObject({
    kind: 'turn',
    parts: [
      { kind: 'reasoning', text: 'Thinking' },
      { kind: 'text', text: 'Answer' }
    ]
  })
})

it('rebuilds a reasoning part from a row whose only reasoning is reasoning_details', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Please', row_id: 1 },
      {
        role: 'assistant',
        reasoning_details: [{ type: 'reasoning.text', text: 'Thinking', signature: 'signed' }],
        row_id: 2
      }
    ],
    atStart
  )

  expect(items[1]).toEqual({
    kind: 'turn',
    id: 'u:1/turn/0',
    state: 'complete',
    rowIds: [2],
    parts: [
      { kind: 'reasoning', id: 'u:1/turn/0/reasoning/0', text: 'Thinking', streaming: false }
    ]
  })
})

it('lets reasoning and reasoning_content win over reasoning_details', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Please', row_id: 1 },
      {
        role: 'assistant',
        text: 'Answer',
        reasoning: 'From reasoning',
        reasoning_content: 'From content',
        reasoning_details: [{ type: 'reasoning.text', text: 'From details' }],
        row_id: 2
      },
      {
        role: 'assistant',
        text: 'Again',
        reasoning_content: 'Content wins',
        reasoning_details: [{ type: 'reasoning.text', text: 'From details' }],
        row_id: 3
      }
    ],
    atStart
  )

  expect(items[1]).toMatchObject({
    parts: [
      { kind: 'reasoning', text: 'From reasoning' },
      { kind: 'text', text: 'Answer' },
      { kind: 'reasoning', text: 'Content wins' },
      { kind: 'text', text: 'Again' }
    ]
  })
})

it('skips a row whose reasoning_details holds only unreadable or malformed details', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Please', row_id: 1 },
      { role: 'assistant', reasoning_details: [{ type: 'reasoning.encrypted', data: 'blob' }], row_id: 2 },
      { role: 'assistant', reasoning_details: '{"broken', row_id: 3 }
    ],
    atStart
  )

  expect(items).toEqual([{ kind: 'user', id: 'u:1', text: 'Please', rowId: 1, ordinal: 0 }])
})

it('names a turn before any user message start/turn/0', () => {
  const items = itemsFromHistory([{ role: 'assistant', text: 'Welcome', row_id: 1 }], atStart)

  expect(items).toEqual([
    {
      kind: 'turn',
      id: 'start/turn/0',
      state: 'complete',
      rowIds: [1],
      parts: [{ kind: 'text', id: 'start/turn/0/text/0', segment: 0, text: 'Welcome', streaming: false }]
    }
  ])
})

it('numbers a page’s user messages from its firstOrdinal', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Earlier page', row_id: 20 },
      { role: 'assistant', text: 'Reply', row_id: 21 },
      { role: 'user', text: 'This page', row_id: 22 }
    ],
    { firstOrdinal: 5 }
  )

  expect(items[0]).toMatchObject({ kind: 'user', id: 'u:20', ordinal: 5 })
  expect(items[2]).toMatchObject({ kind: 'user', id: 'u:22', ordinal: 6 })
  expect(items[1]).toMatchObject({ kind: 'turn', id: 'u:20/turn/0' })
})

it('keeps items plain JSON through a round trip', () => {
  const items = itemsFromHistory(
    [
      { role: 'user', text: 'Hi', row_id: 1, timestamp: 10 },
      { role: 'assistant', text: 'Hello', reasoning: 'Greet', row_id: 2 },
      {
        role: 'tool',
        name: 'search_files',
        tool_call_id: 'call_1',
        context: '*.ts',
        args: { pattern: '*.ts' },
        row_id: 3
      },
      {
        role: 'assistant',
        text: '[ci posted a card abc]',
        display_kind: 'plugin_card',
        display_metadata: { display_text: 'Green.', plugin_card: { plugin_id: 'ci', card_id: 'c1' } },
        timestamp: 11
      },
      { role: 'system', text: 'Summary.', row_kind: 'compaction' }
    ],
    atStart
  )

  expect(JSON.parse(JSON.stringify(items))).toEqual(items)
})
