import { act, type ReactElement } from 'react'
import { createRoot } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import type { DelegatedTask, ToolPart as Part } from '../model'
import { createOpenStore, RowContext } from './row-state'
import { ToolPart } from './tool-part'
import { rowText, taskMeta, taskState } from './tool-view'

const found: DelegatedTask = {
  key: 'a', goal: 'Find every caller', status: 'completed', summary: '3 callers', durationS: 14
}
const bench: DelegatedTask = { key: 'b', goal: 'Benchmark uploads', status: 'running', now: 'node bench.mjs' }
const part: Part = {
  kind: 'tool', id: 'tool:1', name: 'delegate_task', toolKind: 'delegate', state: 'running',
  label: 'Delegate', summary: 'Profiled', tasks: [found, bench]
}

afterEach(() => { vi.useRealTimers() })

async function render(element: ReactElement) {
  const rows = { open: createOpenStore(), copy: vi.fn(async () => {}) }
  const root = createRoot({ textComponentTypes: ['button', 'span', 'p', 'pre'] })
  const wrap = (child: ReactElement) => <RowContext value={rows}>{child}</RowContext>
  await act(async () => root.render(wrap(element)))
  const all = (type: string) => root.container.queryAll(node => node.type === type)
  return {
    all,
    text: () => JSON.stringify(root.container.toJSON()),
    press: () => act(async () => { (all('button')[0]!.props.onClick as () => void)() }),
    rerender: (child: ReactElement) => act(async () => root.render(wrap(child)))
  }
}

it('counts the tasks and those done, "Delegated" once the call has ended', () => {
  expect(rowText(part)).toBe('Delegating 2 tasks · 1 of 2 done')
  expect(rowText({ ...part, state: 'done' })).toBe('Delegated 2 tasks · 1 of 2 done')
  expect(rowText({ ...part, state: 'failed', tasks: [{ ...bench, status: 'failed' }] }))
    .toBe('Delegated 1 task · 0 of 1 done · failed')
  expect(rowText({ ...part, state: 'done', tasks: [] })).toBe('Profiled')
})

it.each([
  ['queued', 'spinner', 'Queued'],
  ['running', 'spinner', 'Running'],
  ['completed', 'check', 'Done'],
  ['failed', 'failed', 'Failed'],
  ['interrupted', 'stopped', 'Interrupted']
] as const)('gives a %s task the %s glyph', (status, glyph, word) => {
  expect(taskState({ ...bench, status }, true)).toEqual({ glyph, status: word })
})

it('says what a running task is doing now, and a finished task its summary', () => {
  expect(taskMeta(bench, true, 31)).toBe('Running · 31 s · now: node bench.mjs')
  expect(taskMeta(found, true, undefined)).toBe('Done · 14 s · 3 callers')
  expect(taskMeta({ ...bench, status: 'failed', summary: 'Out of disk' }, true, undefined))
    .toBe('Failed · Out of disk')
})

it('does not keep a task spinning once its call has ended', () => {
  expect(taskState(bench, false)).toEqual({ glyph: 'stopped', status: 'Not finished' })
  expect(taskMeta(bench, false, undefined)).toBe('Not finished')
})

it('shows the lines while the call runs, and afterwards when its row is opened', async () => {
  const view = await render(<ToolPart part={part} />)
  expect(view.all('li')).toHaveLength(2)
  expect(view.text()).toContain('Find every caller')
  expect(view.text()).toContain('now: node bench.mjs')

  await view.rerender(<ToolPart part={{ ...part, state: 'done' }} />)
  expect(view.all('li')).toHaveLength(0)
  await view.press()
  expect(view.all('li')).toHaveLength(2)
})

it("ticks a running task's time from when it was first seen", async () => {
  vi.useFakeTimers()
  vi.setSystemTime(10_000)
  const view = await render(<ToolPart part={{ ...part, tasks: [{ ...bench, startedAt: 7_000 }] }} />)
  expect(view.text()).toContain('Running · 3 s')
  await act(async () => { vi.advanceTimersByTime(2_000) })
  expect(view.text()).toContain('Running · 5 s')
})
