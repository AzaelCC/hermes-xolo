import { expect, it } from 'vitest'
import type { TurnItem } from '../model'
import { hasTurnContent } from './turn-item'

const emptyTurn: TurnItem = { kind: 'turn', id: 'turn', state: 'complete', parts: [], rowIds: [] }
const emptyReply = { kind: 'text', id: 'reply', segment: 0, text: '', streaming: false } as const

it.each(['complete', 'interrupted'] as const)('skips a %s turn whose reply is empty', state => {
  expect(hasTurnContent({ ...emptyTurn, state, parts: [emptyReply] })).toBe(false)
})

it.each(['running', 'failed'] as const)('keeps a %s turn for its status even without parts', state => {
  expect(hasTurnContent({ ...emptyTurn, state })).toBe(true)
})

it('keeps a complete turn with visible reply text', () => {
  expect(hasTurnContent({ ...emptyTurn, parts: [{ ...emptyReply, text: 'Done.' }] })).toBe(true)
})
