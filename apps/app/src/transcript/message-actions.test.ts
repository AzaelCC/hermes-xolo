import { expect, it } from 'vitest'
import { clockTime, messageText, messageTitle } from './message-actions'
import type { TurnItem, UserItem } from './model'

const at = new Date(2026, 0, 1, 12, 43).getTime()
const user: UserItem = { kind: 'user', id: 'u:1', ordinal: 0, text: 'Run **it** again.' }
const turn: TurnItem = {
  kind: 'turn', id: 'u:1/turn/0', state: 'complete', rowIds: [],
  parts: [
    { kind: 'reasoning', id: 'r', text: 'Thinking it over.', streaming: false },
    { kind: 'text', id: 't0', segment: 0, text: 'First, **this**.', streaming: false },
    { kind: 'tool', id: 'tool:1', name: 'terminal', toolKind: 'run', state: 'done', output: 'secret output' },
    { kind: 'text', id: 't1', segment: 1, text: '', streaming: false },
    { kind: 'text', id: 't2', segment: 2, text: '```sh\npnpm check\n```', streaming: false }
  ]
}

it('copies a user’s text as it is', () => {
  expect(messageText(user)).toBe('Run **it** again.')
})

it('copies a reply’s Markdown text parts, joined, without its tool rows or reasoning', () => {
  expect(messageText(turn)).toBe('First, **this**.\n\n```sh\npnpm check\n```')
  expect(messageText({ ...turn, parts: turn.parts.slice(0, 1) })).toBe('')
})

it('names a user message and its time, and leaves out a time it does not have', () => {
  expect(messageTitle({ ...user, at })).toBe(`Your message · ${clockTime(at)}`)
  expect(messageTitle(user)).toBe('Your message')
  expect(clockTime(at)).toMatch(/12.43/)
})

it('names a reply seen running by its end and its length, and a stored one by its time', () => {
  expect(messageTitle({ ...turn, startedAt: at - 19_000, endedAt: at })).toBe(`Reply · ${clockTime(at)} · 19 s`)
  expect(messageTitle({ ...turn, at })).toBe(`Reply · ${clockTime(at)}`)
  // Still running: no time to give yet.
  expect(messageTitle({ ...turn, state: 'running', startedAt: at })).toBe('Reply')
})
