import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import { expect, it } from 'vitest'
import { activityLabel, runningTurn } from './activity'
import { applyEvent } from './events'
import type { ToolPart, TranscriptState, TurnItem, TurnPart } from './model'
import { repaint } from './repaint'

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

type Frame = [type: string, payload?: Record<string, unknown>]

/** What the bar says after each of the host's events in turn. */
function labelsAfter(frames: Frame[]) {
  let state: TranscriptState = { items: [] }
  const labels = frames.map(([type, payload = {}]) => {
    state = applyEvent(state, { type, session_id: 's', payload } as GatewayEvent, 0)
    return activityLabel(runningTurn(state.items)!)
  })
  return { state, labels: labels.slice(1) }
}

const start: Frame = ['message.start', { turn_id: 't' }]
const status = (text: string): Frame => ['status.update', { kind: 'status', text }]
const step = (id: string): Frame => ['tool.start', { tool_id: id, name: 'terminal', context: `step ${id}` }]
const thought: Frame = ['reasoning.delta', { text: 'Hm.' }]
const written: Frame = ['message.delta', { text: 'So', segment: 0 }]

it('lets a status give way to thinking, and thinking to writing', () => {
  expect(labelsAfter([start, status('Compacting'), thought, written]).labels)
    .toEqual(['Compacting', 'Thinking', 'Writing'])
})

it('ends on a status that is newer than the step', () => {
  expect(labelsAfter([start, status('Planning'), step('a'), status('Compacting')]).labels)
    .toEqual(['Planning', 'step a', 'Compacting'])
})

it('takes a repeated status again after newer work', () => {
  const done: Frame = ['tool.complete', { tool_id: 'a', name: 'terminal' }]
  expect(labelsAfter([start, status('Compacting'), step('a'), done, status('Compacting')]).labels)
    .toEqual(['Compacting', 'step a', 'Working', 'Compacting'])
})

it('gives way to a step that is first heard of as it completes', () => {
  const done: Frame = ['tool.complete', { tool_id: 'a', name: 'terminal' }]
  expect(labelsAfter([start, status('Compacting'), done]).labels).toEqual(['Compacting', 'Working'])
})

it.each([
  ['keeps the status when the host says nothing newer', '', 'Compacting'],
  ['says Writing when the reply grew while away', 'So far.', 'Writing']
])('after a reconnect mid-turn %s', (_name, assistant, label) => {
  const { state } = labelsAfter([start, status('Compacting')])
  const after = repaint(state, { rows: [], running: true, inflight: { assistant } })
  expect(activityLabel(runningTurn(after.items)!)).toBe(label)
})

it('says Working for a running turn first seen after a reconnect', () => {
  const after = repaint({ items: [] }, { rows: [], running: true })
  expect(activityLabel(runningTurn(after.items)!)).toBe('Working')
})
