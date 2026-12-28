import { expect, it } from 'vitest'
import { activityLabel, runningTurn } from './activity'
import type { ToolPart, TurnItem, TurnPart } from './model'

const turn = (parts: TurnPart[] = [], status?: string): TurnItem => ({
  kind: 'turn', id: 'turn', state: 'running', parts, rowIds: [],
  ...(status === undefined ? {} : { status: { kind: 'status', text: status } })
})
const tool = (id: string, state: ToolPart['state'], context: string): ToolPart =>
  ({ kind: 'tool', id, name: 'terminal', toolKind: 'run', context, state })
const reasoning = (streaming: boolean): TurnPart => ({ kind: 'reasoning', id: 'r', text: 'Hm.', streaming })
const reply = (streaming: boolean): TurnPart =>
  ({ kind: 'text', id: 't', segment: 0, text: 'So', streaming })

it.each([
  ['the latest status, over a running row', turn([tool('a', 'running', 'pnpm test')], 'Compacting'), 'Compacting'],
  ['the running row, when the status is blank', turn([tool('a', 'running', 'pnpm test')], '  '), 'pnpm test'],
  ['the latest of the running rows', turn([tool('a', 'running', 'first'), tool('b', 'running', 'second')]), 'second'],
  ['the running row, over a reply arriving after it', turn([tool('a', 'running', 'pnpm test'), reply(true)]), 'pnpm test'],
  ['Thinking while reasoning arrives', turn([tool('a', 'done', 'pnpm test'), reasoning(true)]), 'Thinking'],
  ['Writing while the reply arrives', turn([reasoning(false), reply(true)]), 'Writing'],
  ['Working between parts', turn([tool('a', 'done', 'pnpm test')]), 'Working'],
  ['Working before anything arrives', turn(), 'Working']
])('says %s', (_name, item, label) => {
  expect(activityLabel(item)).toBe(label)
})

it('is about the running turn, and about none once it has ended', () => {
  const running = turn()
  expect(runningTurn([{ ...turn(), id: 'old', state: 'complete' }, running])).toBe(running)
  for (const state of ['complete', 'failed', 'interrupted'] as const) {
    expect(runningTurn([{ ...running, state }])).toBeUndefined()
  }
})
