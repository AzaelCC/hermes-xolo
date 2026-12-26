import { expect, it } from 'vitest'
import type { ToolPart, TurnItem } from '../model'
import {
  argumentsText, diffLines, foldText, formatDuration, isFromHistory, outputView, rowText
} from './tool-view'

const part: ToolPart = { kind: 'tool', id: 'tool:1', name: 'terminal', toolKind: 'run', state: 'done' }
const turn: TurnItem = { kind: 'turn', id: 'u:1/turn/0', state: 'complete', parts: [part], rowIds: [] }
const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n')

it('reads the summary when done, else the label, context or name', () => {
  const all = { ...part, summary: 'Ran the tests', label: 'Tests', context: 'pnpm test' }
  expect(rowText(all)).toBe('Ran the tests')
  expect(rowText({ ...all, state: 'running' })).toBe('Tests')
  expect(rowText({ ...part, context: 'pnpm test' })).toBe('pnpm test')
  expect(rowText(part)).toBe('terminal')
})

it('says failed only for a row the host reported as failed', () => {
  expect(rowText({ ...part, context: 'pnpm test', state: 'failed' })).toBe('pnpm test · failed')
  // Output that mentions an error is not a failure.
  expect(rowText({ ...part, summary: 'Found 3 errors', output: 'error: boom' })).toBe('Found 3 errors')
})

it('writes a duration in seconds, then minutes', () => {
  expect([0, 12.9, 63, 3599].map(formatDuration)).toEqual(['0 s', '12 s', '1 m 3 s', '59 m 59 s'])
})

it('shows a run command as a command line and other arguments as JSON', () => {
  expect(argumentsText({ ...part, args: { command: 'pnpm test' } })).toBe('$ pnpm test')
  expect(argumentsText({ ...part, toolKind: 'read', args: { path: 'a.ts' } })).toBe('{\n  "path": "a.ts"\n}')
  expect(argumentsText({ ...part, args: { code: 'print(1)' } })).toBe('{\n  "code": "print(1)"\n}')
  expect(argumentsText({ ...part, argsText: 'raw' })).toBe('raw')
  expect(argumentsText({ ...part, args: {} })).toBeUndefined()
})

it('reads the host rendering of a diff: no colour codes or heading, one kind per line', () => {
  const ansi = (text: string) => `\u001b[38;2;255;255;255;48;2;120;20;20m${text}\u001b[0m`
  const diff = [
    '  ┊ review diff', ansi('a/x.ts → b/x.ts'), ansi('@@ -1,2 +1,3 @@'), ansi(' function f() {'),
    ansi('-  return a'), ansi('+  return b'), ansi('--- a removed SQL comment'), '… omitted 4 diff line(s)', ''
  ].join('\n')
  expect(diffLines(diff)).toEqual([
    { kind: 'note', text: 'a/x.ts → b/x.ts' },
    { kind: 'note', text: '@@ -1,2 +1,3 @@' },
    { kind: 'context', text: 'function f() {' },
    { kind: 'removed', text: '  return a' },
    { kind: 'added', text: '  return b' },
    { kind: 'removed', text: '-- a removed SQL comment' },
    { kind: 'note', text: '… omitted 4 diff line(s)' }
  ])
  expect(diffLines('--- a/x\n+++ b/x\n@@ -1 +1 @@').map(line => line.kind)).toEqual(['note', 'note', 'note'])
})

it('cuts the output at 12 lines, and Show all stops at 2,000', () => {
  expect(outputView(`${lines(12)}\n`, false)).toEqual({ text: lines(12), total: 12, cut: false, capped: false })
  expect(outputView(lines(214), false)).toEqual({ text: lines(12), total: 214, cut: true, capped: false })
  expect(outputView(lines(2_000), true)).toEqual({ text: lines(2_000), total: 2_000, cut: false, capped: false })
  expect(outputView(lines(2_001), true)).toEqual({ text: lines(2_000), total: 2_001, cut: false, capped: true })
})

it('knows a row from history by the timings only a live call has', () => {
  expect(isFromHistory(part)).toBe(true)
  expect(isFromHistory({ ...part, startedAt: 1 })).toBe(false)
  expect(isFromHistory({ ...part, durationS: 1 })).toBe(false)
  expect(isFromHistory({ ...part, state: 'running' })).toBe(false)
})

it('folds only a completed turn with tool rows', () => {
  const timed = { ...turn, startedAt: 1_000, endedAt: 64_000, parts: Array<ToolPart>(12).fill(part) }
  expect(foldText(timed)).toBe('12 steps · 1 m 3 s')
  expect(foldText(turn)).toBe('1 step')
  for (const state of ['running', 'failed', 'interrupted'] as const) expect(foldText({ ...timed, state })).toBeUndefined()
  expect(foldText({ ...turn, parts: [] })).toBeUndefined()
})
