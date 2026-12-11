import { expect, it } from 'vitest'
import { itemsFromHistory } from '../transcript/history'
import type { ToolPart, TurnPart } from '../transcript/model'
import {
  everyKindRows,
  LARGE_SESSION_ROWS,
  LARGE_SESSION_TITLE,
  largeSessionRows
} from './sessions'

const FIXED_NOW = 1_700_000_000_000
const atStart = { firstOrdinal: 0 }

/** Every part of the every-kind session's turns, in order. */
function everyKindParts(): TurnPart[] {
  return itemsFromHistory(everyKindRows(FIXED_NOW), atStart).flatMap(item =>
    item.kind === 'turn' ? item.parts : []
  )
}

it('builds every transcript item kind from the every-kind session’s stored rows', () => {
  const items = itemsFromHistory(everyKindRows(FIXED_NOW), atStart)

  expect(new Set(items.map(item => item.kind))).toEqual(
    new Set(['user', 'turn', 'pluginCard', 'notice'])
  )
  expect(items.filter(item => item.kind === 'user').map(item => item.ordinal)).toEqual([0, 1, 2])
})

it('builds every turn part kind, and every tool kind', () => {
  const parts = everyKindParts()

  expect(new Set(parts.map(part => part.kind))).toEqual(new Set(['text', 'reasoning', 'tool']))
  const tools = parts.filter((part): part is ToolPart => part.kind === 'tool')
  expect(new Set(tools.map(part => part.toolKind))).toEqual(
    new Set(['read', 'search', 'edit', 'write', 'run', 'web', 'delegate', 'other'])
  )
  // The stored collection is done, and the edit is the one row that carries its diff (§4.1).
  expect(tools.every(part => part.state === 'done')).toBe(true)
  expect(tools.filter(part => part.diff !== undefined)).toHaveLength(1)
})

it('holds a failed turn the host keeps for a retry', () => {
  const turns = itemsFromHistory(everyKindRows(FIXED_NOW), atStart).filter(
    item => item.kind === 'turn'
  )

  expect(turns.map(turn => turn.state)).toEqual(['complete', 'failed'])
  expect(turns[1]?.error).toEqual({
    message: 'The benchmark host ran out of disk space (ENOSPC) while writing the 200 MB file.',
    retryable: true
  })
})

it('holds the rich reply a text part draws: Markdown, math, code, Mermaid, links and files', () => {
  const text = everyKindParts()
    .flatMap(part => (part.kind === 'text' ? [part.text] : []))
    .join('\n')

  for (const content of [
    '| File | Change | Lines |',
    '- `uploadFile()` awaits the server’s committed receipt.',
    '$T \\le 5000\\ \\text{ms}$',
    '$$',
    '\\bar{x} = \\frac{1}{50}\\sum_{i=1}^{50} x_i',
    '```typescript',
    '```hcl',
    '```mermaid',
    'Runner[Upload] --> Host',
    '](https://github.com/AzaelCC/hermes-xolo/pull/117)',
    '](mailto:ops@example.com)',
    '![Upload time per run (ms), before the fix](timings.svg)',
    'MEDIA: /Users/demo/atlas/timings.svg',
    'MEDIA: /Users/demo/atlas/timings.csv',
    '::preview{file="timings.html"}'
  ]) {
    expect(text).toContain(content)
  }
})

it('generates R17’s 2,000-message session, and reads every row without a skip', () => {
  const rows = largeSessionRows(FIXED_NOW)

  expect(rows).toHaveLength(LARGE_SESSION_ROWS)
  expect(rows.filter(row => row.role === 'user')).toHaveLength(LARGE_SESSION_ROWS / 2)
  // Every row is its own text, so the count cannot come from a repeated line.
  expect(new Set(rows.map(row => `${row.role}:${row.text}`)).size).toBe(LARGE_SESSION_ROWS)
  // It is generated, not committed: another start produces the same rows, at another time.
  expect(largeSessionRows(FIXED_NOW)).toEqual(rows)
  expect(largeSessionRows(FIXED_NOW + 60_000)).not.toEqual(rows)

  const items = itemsFromHistory(rows, atStart)
  expect(items).toHaveLength(LARGE_SESSION_ROWS)
  expect(items.every((item, index) => item.kind === (index % 2 === 0 ? 'user' : 'turn'))).toBe(
    true
  )
  expect(items.at(-1)).toMatchObject({ kind: 'turn', state: 'complete' })
  expect(LARGE_SESSION_TITLE).not.toBe('')
})
