import { expect, it } from 'vitest'
import type { TurnItem } from '../model'
import { hasTurnContent } from './turn-item'

const emptyTurn: TurnItem = { kind: 'turn', id: 'turn', state: 'complete', parts: [], rowIds: [] }
const emptyReply = { kind: 'text', id: 'reply', segment: 0, text: '', streaming: false } as const

it.each(['complete', 'interrupted'] as const)('skips a %s turn whose reply is empty', state => {
  expect(hasTurnContent({ ...emptyTurn, state, parts: [emptyReply] })).toBe(false)
})

it('keeps a failed turn for its banner even without parts', () => {
  expect(hasTurnContent({ ...emptyTurn, state: 'failed' })).toBe(true)
})

it('skips a running turn with nothing to show yet: the activity bar says it runs', () => {
  expect(hasTurnContent({ ...emptyTurn, state: 'running' })).toBe(false)
})

it('keeps a complete turn with visible reply text', () => {
  expect(hasTurnContent({ ...emptyTurn, parts: [{ ...emptyReply, text: 'Done.' }] })).toBe(true)
})
