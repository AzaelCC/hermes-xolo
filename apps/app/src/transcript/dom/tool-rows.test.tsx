import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import { act, type ReactElement } from 'react'
import { createRoot } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { applyEvent } from '../events'
import { itemsFromHistory } from '../history'
import type { ToolPart as Part, TranscriptState, TurnItem as Turn } from '../model'
import { repaint } from '../repaint'
import { createOpenStore, RowContext } from './row-state'
import { ToolPart } from './tool-part'
import { TurnItem } from './turn-item'

const part: Part = {
  kind: 'tool', id: 'tool:1', name: 'terminal', toolKind: 'run', state: 'done', args: { command: 'pnpm test' }
}
const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n')

afterEach(() => { vi.useRealTimers() })

async function render(element: ReactElement, rows = { open: createOpenStore(), copy: vi.fn(async () => {}) }) {
  const root = createRoot({ textComponentTypes: ['button', 'span', 'p', 'pre'] })
  const wrap = (child: ReactElement) => <RowContext value={rows}>{child}</RowContext>
  await act(async () => root.render(wrap(element)))
  const all = (type: string) => root.container.queryAll(node => node.type === type)
  // A reply's root holds a ref to its own node, which JSON cannot follow.
  const text = () => JSON.stringify(root.container.toJSON(), (key, value: unknown) => key === 'ref' ? undefined : value)
  const textOf = (node: (typeof root.container)['children'][number]): string =>
    typeof node === 'string' ? node : node.children.map(textOf).join('')
  const button = (name: string) => {
    const found = all('button').find(node => textOf(node).includes(name))
    if (found === undefined) throw new Error(`No button "${name}"`)
    return found
  }
  return {
    all, text, textOf, button, rows,
    press: (name: string) => act(async () => { (button(name).props.onClick as () => void)() }),
    rerender: (child: ReactElement) => act(async () => root.render(wrap(child)))
  }
}

it('is a button with aria-expanded that opens to the command and the diff with its markers', async () => {
  const view = await render(<ToolPart part={{ ...part, startedAt: 1, diff: '@@ -1 +1 @@\n-a\n+b' }} />)
  expect(view.button('terminal').props['aria-expanded']).toBe(false)
  expect(view.all('pre')).toHaveLength(0)
  await view.press('terminal')
  expect(view.button('terminal').props['aria-expanded']).toBe(true)
  const [args, diff] = view.all('pre')
  expect(view.textOf(args!)).toBe('$ pnpm test')
  expect(view.textOf(diff!)).toContain('−a')
  expect(view.textOf(diff!)).toContain('+b')
  expect(view.text()).not.toContain('kept in the session')
})

it('shows 12 lines of output, then all of them, and copies the whole output', async () => {
  const output = lines(2_500)
  const view = await render(<ToolPart part={{ ...part, startedAt: 1, output }} />)
  await view.press('terminal')
  const shown = () => view.textOf(view.all('pre').at(-1)!).split('\n').length
  expect(shown()).toBe(12)
  await view.press('Show all 2,500 lines')
  expect(shown()).toBe(2_000)
  expect(view.text()).toContain('Showing the first ')
  await view.press('Copy')
  expect(view.rows.copy).toHaveBeenCalledWith(output)
})

it('says so when the history kept no output', async () => {
  const view = await render(<ToolPart part={part} />)
  await view.press('terminal')
  expect(view.text()).toContain("Output isn't kept in the session's history")
})

it('shows a spinner and the elapsed time while it runs', async () => {
  vi.useFakeTimers({ now: 20_000 })
  const view = await render(<ToolPart part={{ ...part, state: 'running', context: 'pnpm test', startedAt: 8_000 }} />)
  expect(view.all('svg')[0]!.props.className).toContain('animate-spin')
  expect(view.textOf(view.button('pnpm test'))).toBe('pnpm test · 12 s')
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
  expect(view.textOf(view.button('pnpm test'))).toBe('pnpm test · 13 s')
})

it('gives a failed row, and no other, a danger glyph', async () => {
  const failed = await render(<ToolPart part={{ ...part, state: 'failed' }} />)
  expect(failed.textOf(failed.button('terminal'))).toBe('terminal · failed')
  expect(failed.all('svg')[0]!.props.className).toContain('text-danger')
  const done = await render(<ToolPart part={{ ...part, summary: 'Error: none' }} />)
  expect(done.all('svg')[0]!.props.className).not.toContain('text-danger')
})

const turn: Turn = {
  kind: 'turn', id: 'u:1/turn/0', state: 'complete', rowIds: [], startedAt: 0, endedAt: 63_000,
  parts: [
    { ...part, context: 'first row' },
    { kind: 'text', id: 'u:1/turn/0/text/0', segment: 0, text: 'Between the rows.', streaming: false },
    { ...part, id: 'tool:2', context: 'second row' }
  ]
}

it('folds a completed turn into one chip and keeps the reply text', async () => {
  const view = await render(<TurnItem item={turn} />)
  expect(view.all('button')).toHaveLength(1)
  expect(view.button('2 steps · 1 m 3 s').props['aria-expanded']).toBe(false)
  expect(view.text()).toContain('Between the rows.')
  await view.press('2 steps')
  expect(view.all('button').map(view.textOf)).toEqual(['2 steps · 1 m 3 s', 'first row', 'second row'])
})

it.each(['running', 'failed'] as const)('leaves a %s turn unfolded', async state => {
  const view = await render(<TurnItem item={{ ...turn, state }} />)
  expect(view.all('button').map(view.textOf)).toEqual(['first row', 'second row'])
})

it('keeps the fold and a row open across a repaint, by id', async () => {
  const user = { role: 'user', text: 'Run the tests', row_id: 1 } as const
  let state: TranscriptState = { items: itemsFromHistory([user], { firstOrdinal: 0 }) }
  for (const event of [
    { type: 'message.start', payload: { turn_id: 't' } },
    { type: 'tool.start', payload: { tool_id: 'a', name: 'terminal', args: { command: 'pnpm test' } } },
    { type: 'tool.complete', payload: { tool_id: 'a', name: 'terminal', summary: 'Ran the tests', result_text: 'ok' } },
    { type: 'message.complete', payload: { text: 'Done.', status: 'complete' } }
  ]) state = applyEvent(state, { ...event, session_id: 's' } as GatewayEvent, 1_000)
  const drawn = () => state.items[1] as Turn

  const view = await render(<TurnItem item={drawn()} />)
  await view.press('1 step')
  await view.press('Ran the tests')
  const before = drawn()

  state = repaint(state, {
    rows: [
      user,
      { role: 'tool', tool_call_id: 'a', name: 'terminal', args: { command: 'pnpm test' }, row_id: 2 },
      { role: 'assistant', text: 'Done.', row_id: 3 }
    ],
    running: false
  })
  expect(drawn()).not.toBe(before)
  await view.rerender(<TurnItem item={drawn()} />)

  expect(view.button('1 step').props['aria-expanded']).toBe(true)
  expect(view.button('Ran the tests').props['aria-expanded']).toBe(true)
  expect(view.text()).toContain('$ pnpm test')
})

it('keeps a row open when it leaves the list and is mounted again', async () => {
  const view = await render(<ToolPart part={part} />)
  await view.press('terminal')
  await view.rerender(<></>)
  expect(view.all('button')).toHaveLength(0)
  await view.rerender(<ToolPart part={part} />)
  expect(view.button('terminal').props['aria-expanded']).toBe(true)
})
