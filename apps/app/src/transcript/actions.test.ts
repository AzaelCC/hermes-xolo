import { expect, it } from 'vitest'
import {
  answeredRewrite,
  beginRewrite,
  failedRewrite,
  truncateParams,
  turnsAfter
} from './actions'
import { applyEvent } from './events'
import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import type { TextPart, TranscriptItem, TranscriptState, TurnItem, UserItem } from './model'

const user = (
  id: string,
  text: string,
  ordinal: number,
  rowId?: number,
  status?: UserItem['status']
): UserItem => ({
  kind: 'user',
  id,
  text,
  ordinal,
  ...(rowId === undefined ? {} : { rowId }),
  ...(status === undefined ? {} : { status })
})

const textPart = (turnId: string, text: string): TextPart => ({
  kind: 'text',
  id: `${turnId}/text/0`,
  segment: 0,
  text,
  streaming: false
})

const turn = (id: string, rowIds: number[], text = 'Reply'): TurnItem => ({
  kind: 'turn',
  id,
  state: 'complete',
  parts: [textPart(id, text)],
  rowIds
})

const stateOf = (...items: TranscriptItem[]): TranscriptState => ({ items })

// ---- §7.2 parameters -------------------------------------------------------------------------

it('targets a reply retry and an edit on a single-turn session by row id, allowing empty truncation', () => {
  const items: TranscriptItem[] = [
    user('u:1', 'Count.', 0, 1),
    turn('u:1/turn/0', [2])
  ]
  const expected = {
    truncate_before_row_id: 1,
    confirm_truncate: true,
    confirm_empty_truncate: true,
    rebind_survivor_row_ids: [1, 2]
  }
  expect(truncateParams(items, items[0] as UserItem)).toEqual(expected)
  expect(truncateParams(items, items[0] as UserItem)).not.toHaveProperty('confirm_deep_truncate')
  expect(truncateParams(items, items[0] as UserItem)).not.toHaveProperty('truncate_before_user_ordinal')
})

it('needs confirm_deep_truncate only when a later user message goes', () => {
  const items: TranscriptItem[] = [
    user('u:1', 'First.', 0, 1),
    turn('u:1/turn/0', [2]),
    user('u:4', 'Second.', 1, 4),
    turn('u:4/turn/0', [5]),
    user('u:6', 'Third.', 2, 6),
    turn('u:6/turn/0', [7])
  ]
  expect(truncateParams(items, items[0] as UserItem)).toMatchObject({
    truncate_before_row_id: 1,
    confirm_deep_truncate: true,
    confirm_empty_truncate: true
  })
  expect(truncateParams(items, items[4] as UserItem)).toMatchObject({
    truncate_before_row_id: 6,
    confirm_empty_truncate: true
  })
  expect(truncateParams(items, items[4] as UserItem)).not.toHaveProperty('confirm_deep_truncate')
  expect(truncateParams(items, items[4] as UserItem).rebind_survivor_row_ids).toEqual([1, 2, 4, 5, 6, 7])

  // The user confirmed after a deep refusal: the flag goes even if the target is now the last turn.
  expect(truncateParams(items, items[4] as UserItem, { confirmed: true })).toMatchObject({
    confirm_deep_truncate: true
  })
})

it('falls back to the ordinal without a row id, and gates an empty cut on ordinal 0', () => {
  const first: TranscriptItem[] = [user('u:local:0', 'First.', 0), turn('u:local:0/turn/0', [])]
  expect(truncateParams(first, first[0] as UserItem)).toEqual({
    truncate_before_user_ordinal: 0,
    confirm_truncate: true,
    confirm_empty_truncate: true,
    rebind_survivor_row_ids: []
  })

  const later: TranscriptItem[] = [
    user('u:1', 'First.', 0, 1),
    turn('u:1/turn/0', [2]),
    user('u:local:1', 'Second.', 1)
  ]
  const params = truncateParams(later, later[2] as UserItem)
  expect(params).toEqual({
    truncate_before_user_ordinal: 1,
    confirm_truncate: true,
    rebind_survivor_row_ids: [1, 2]
  })
})

it('counts the user messages after the target, not refused prompts', () => {
  const items: TranscriptItem[] = [
    user('u:1', 'First.', 0, 1),
    turn('u:1/turn/0', [2]),
    user('u:3', 'Second.', 1, 3),
    user('u:local:1', 'Lost.', 1, undefined, 'failed'),
    turn('u:3/turn/0', [4])
  ]
  expect(turnsAfter(items, items[0] as UserItem)).toBe(1)
  expect(turnsAfter(items, items[2] as UserItem)).toBe(0)
})

// ---- §7.3 transitions ------------------------------------------------------------------------

const sessionWithTwoTurns = (): TranscriptState =>
  stateOf(
    user('u:1', 'First.', 0, 1),
    turn('u:1/turn/0', [2], 'One.'),
    user('u:13', 'Second.', 1, 13),
    turn('u:13/turn/0', [14, 15], 'Two.')
  )

it('begin keeps the target id with the new text, and re-keys the items after it', () => {
  const before = sessionWithTwoTurns()
  const state = beginRewrite(before, { kind: 'edit', targetId: 'u:1', text: 'Edited.' })
  expect(state.items).toEqual([
    { kind: 'user', id: 'u:1', text: 'Edited.', ordinal: 0, rowId: 1, status: 'sending' },
    {
      kind: 'turn',
      id: 'replaced:u:1/turn/0',
      state: 'complete',
      parts: [{ ...textPart('u:1/turn/0', 'One.'), id: 'replaced:u:1/turn/0/text/0' }],
      rowIds: [2],
      replacing: true
    },
    { ...user('u:13', 'Second.', 1, 13), id: 'replaced:u:13', replacing: true },
    {
      kind: 'turn',
      id: 'replaced:u:13/turn/0',
      state: 'complete',
      parts: [{ ...textPart('u:13/turn/0', 'Two.'), id: 'replaced:u:13/turn/0/text/0' }],
      rowIds: [14, 15],
      replacing: true
    }
  ])
  expect(state.pendingAction?.targetId).toBe('u:1')
})

it('a new turn’s events before the answer leave one item per id', () => {
  const before = sessionWithTwoTurns()
  const began = beginRewrite(before, { kind: 'retry', targetId: 'u:1' })
  const frame = (type: GatewayEvent['type'], payload: unknown): GatewayEvent =>
    ({ type, payload }) as GatewayEvent
  const streaming = applyEvent(began, frame('message.start', { turn_id: 't9' }), 1)
  const replied = applyEvent(
    streaming,
    frame('message.delta', { text: 'New', turn_id: 't9', segment: 0, offset: 0 }),
    2
  )
  const ids = replied.items.map(item => item.id)
  expect(ids).toEqual([
    'u:1',
    'replaced:u:1/turn/0',
    'replaced:u:13',
    'replaced:u:13/turn/0',
    'u:1/turn/0'
  ])
  expect(new Set(ids).size).toBe(ids.length)
  expect(replied.pendingAction?.targetId).toBe('u:1')
})

it('answered removes the replaced items, keeps the new turn and rebinds row ids through the map', () => {
  const before = sessionWithTwoTurns()
  let state = beginRewrite(before, { kind: 'edit', targetId: 'u:13', text: 'New second.' })
  state = applyEvent(
    state,
    { type: 'message.start', payload: { turn_id: 't9' } } as GatewayEvent,
    1
  )
  const after = answeredRewrite(state, {
    survivor_row_id_map: { '1': 10, '2': 11, '13': null }
  })
  expect(after.items.map(item => item.id)).toEqual(['u:1', 'u:1/turn/0', 'u:13', 'u:13/turn/0'])
  expect(after.items[0]).toMatchObject({ id: 'u:1', rowId: 10 })
  expect(after.items[1]).toMatchObject({ id: 'u:1/turn/0', rowIds: [11] })
  expect(after.items[2]).toEqual({ kind: 'user', id: 'u:13', text: 'New second.', ordinal: 1 })
  expect(after.items[3]).toMatchObject({ id: 'u:13/turn/0', state: 'running', rowIds: [] })
  expect(after.pendingAction).toBeUndefined()
})

it('answered drops a turn row whose map entry is null, and leaves ids that are not in the map', () => {
  const items: TranscriptItem[] = [
    user('u:1', 'One.', 0, 1),
    turn('u:1/turn/0', [2, 3, 4]),
    user('u:5', 'Two.', 1, 5)
  ]
  const state = beginRewrite(stateOf(...items), { kind: 'edit', targetId: 'u:5', text: 'Changed.' })
  const after = answeredRewrite(state, {
    survivor_row_id_map: { '2': null, '3': 30, '5': null, '999': null }
  })
  expect(after.items[0]).toMatchObject({ id: 'u:1', rowId: 1 })
  expect(after.items[1]).toMatchObject({ id: 'u:1/turn/0', rowIds: [30, 4] })
  expect(after.items[2]).toEqual({ kind: 'user', id: 'u:5', text: 'Changed.', ordinal: 1 })
})

it('answered gives the target its new row id from user_row_id, so the next retry targets a row', () => {
  const before = sessionWithTwoTurns()
  let state = beginRewrite(before, { kind: 'edit', targetId: 'u:1', text: 'Edited.' })
  state = answeredRewrite(state, {
    survivor_row_id_map: { '1': null, '2': 20 },
    user_row_id: 21
  })
  expect(state.items[0]).toEqual({
    kind: 'user', id: 'u:1', text: 'Edited.', ordinal: 0, rowId: 21
  })
  const target = state.items[0] as UserItem
  expect(truncateParams(state.items, target)).toMatchObject({
    truncate_before_row_id: 21,
    confirm_empty_truncate: true
  })
  expect(truncateParams(state.items, target)).not.toHaveProperty('truncate_before_user_ordinal')
})

it('failed restores the items exactly: ids, row ids, text and status, with no replacing mark', () => {
  const before = sessionWithTwoTurns()
  const began = beginRewrite(before, { kind: 'edit', targetId: 'u:1', text: 'Edited.' })
  const failed = failedRewrite(began)
  expect(failed.items).toEqual(before.items)
  expect(failed.items.map(item => item.id)).toEqual(before.items.map(item => item.id))
  expect(failed.items.some(item => item.kind !== 'notice' && item.kind !== 'pluginCard' && item.replacing)).toBe(false)
  expect(failed.pendingAction).toBeUndefined()

  // New-turn events that raced in are dropped with the replaced items.
  const raced = applyEvent(began, { type: 'message.start', payload: { turn_id: 't9' } } as GatewayEvent, 1)
  expect(failedRewrite(raced).items).toEqual(before.items)
})

it('failed keeps notices and local prompts appended while the submit was in flight', () => {
  const before = sessionWithTwoTurns()
  const began = beginRewrite(before, { kind: 'edit', targetId: 'u:1', text: 'Edited.' })
  const notice: TranscriptItem = {
    kind: 'notice',
    id: 'notice:0',
    tone: 'warning',
    text: 'Xolo could not refresh this session. What is shown may be out of date.'
  }
  const prompt = user('u:local:0', 'Sent while waiting.', 2, undefined, 'sending')
  const raced = applyEvent(began, { type: 'message.start', payload: { turn_id: 't9' } } as GatewayEvent, 1)
  const withExtras: TranscriptState = { ...raced, items: [...raced.items, notice, prompt] }
  expect(failedRewrite(withExtras).items).toEqual([...before.items, notice, prompt])
})
