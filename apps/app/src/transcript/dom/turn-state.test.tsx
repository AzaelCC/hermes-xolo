import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import { act, type ReactElement } from 'react'
import { createRoot } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { applyEvent } from '../events'
import type { TranscriptState, TurnItem as Turn } from '../model'
import { PluginCardItem } from './plugin-card-item'
import { createOpenStore, RowContext } from './row-state'
import { TurnItem } from './turn-item'

type Frame = { type: string; payload: Record<string, unknown> }

afterEach(() => { vi.useRealTimers() })

/** The turn the host's events build, each applied at its time. */
function turnAfter(events: [at: number, event: Frame][], state: TranscriptState = { items: [] }) {
  const next = events.reduce(
    (before, [at, event]) => applyEvent(before, { ...event, session_id: 's' } as GatewayEvent, at),
    state
  )
  return { state: next, turn: next.items[0] as Turn }
}

const start: Frame = { type: 'message.start', payload: { turn_id: 't' } }

async function render(element: ReactElement) {
  const copy = vi.fn(async (_text: string) => {})
  const rows = { open: createOpenStore(), copy }
  const root = createRoot({ textComponentTypes: ['button', 'span', 'p', 'pre'] })
  const wrap = (child: ReactElement) => <RowContext value={rows}>{child}</RowContext>
  await act(async () => root.render(wrap(element)))
  type Node = (typeof root.container)['children'][number]
  const textOf = (node: Node, spoken = false): string => {
    if (typeof node === 'string') return node
    if (spoken && node.props['aria-hidden']) return ''
    return node.children.map(child => textOf(child, spoken)).join('')
  }
  const find = (test: (props: Record<string, unknown>, type: string) => boolean) =>
    root.container.queryAll(node => test(node.props, node.type))
  const role = (name: string) => find(props => props.role === name)
  const buttons = () => find((_, type) => type === 'button')
  const button = (name: string) => {
    const found = buttons().find(node => textOf(node).includes(name))
    if (found === undefined) throw new Error(`No button "${name}"`)
    return found
  }
  return {
    copy, textOf, find, role, buttons, button,
    text: () => textOf(root.container as unknown as Node),
    press: (name: string) => act(async () => { (button(name).props.onClick as () => void)() }),
    rerender: (child: ReactElement) => act(async () => root.render(wrap(child)))
  }
}

it('keeps Thinking open while it streams, folds it when the text starts and reopens it', async () => {
  const thinking = turnAfter([
    [1_000, start],
    [1_000, { type: 'reasoning.delta', payload: { text: 'The **runner** is slow.' } }]
  ])
  const view = await render(<TurnItem item={thinking.turn} />)
  expect(view.button('Thinking').props['aria-expanded']).toBe(true)
  // Rendered as Markdown: the emphasis marks are gone.
  expect(view.text()).toContain('The runner is slow.')

  const replying = turnAfter(
    [[5_000, { type: 'message.delta', payload: { text: 'Fixed.', segment: 0, offset: 0 } }]],
    thinking.state
  )
  await view.rerender(<TurnItem item={replying.turn} />)
  expect(view.button('Thought for 4 s').props['aria-expanded']).toBe(false)
  expect(view.text()).not.toContain('slow')
  expect(view.text()).toContain('Fixed.')

  await view.press('Thought for 4 s')
  expect(view.button('Thought for 4 s').props['aria-expanded']).toBe(true)
  expect(view.text()).toContain('The runner is slow.')
})

it('folds Thinking the user closed while it streamed, and opens it on the next activation', async () => {
  const thinking = turnAfter([[0, start], [0, { type: 'reasoning.delta', payload: { text: 'Hm.' } }]])
  const view = await render(<TurnItem item={thinking.turn} />)
  await view.press('Thinking')
  expect(view.button('Thinking').props['aria-expanded']).toBe(false)

  const replying = turnAfter([[2_000, { type: 'message.delta', payload: { text: 'Done.' } }]], thinking.state)
  await view.rerender(<TurnItem item={replying.turn} />)
  expect(view.button('Thought for 2 s').props['aria-expanded']).toBe(false)
  await view.press('Thought for 2 s')
  expect(view.text()).toContain('Hm.')
})

it('says only "Thought" for reasoning read from history, which keeps no timings', async () => {
  const view = await render(<TurnItem item={{
    kind: 'turn', id: 'turn', state: 'complete', rowIds: [],
    parts: [{ kind: 'reasoning', id: 'r', text: 'Hm.', streaming: false }]
  }} />)
  expect(view.textOf(view.button('Thought'))).toBe('Thought')
  expect(view.button('Thought').props['aria-expanded']).toBe(false)
})

it('counts the running turn each second in a status region that announces no seconds', async () => {
  vi.useFakeTimers({ now: 34_000 })
  const running = turnAfter([[0, start], [0, { type: 'status.update', payload: { kind: 'status', text: 'Compacting' } }]])
  const view = await render(<TurnItem item={running.turn} />)
  const [status] = view.role('status')
  expect(view.textOf(status!)).toBe('Working · 34 s · Compacting')
  expect(view.textOf(status!, true)).toBe('Working · Compacting')

  await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
  expect(view.textOf(status!)).toBe('Working · 35 s · Compacting')
  expect(view.textOf(status!, true)).toBe('Working · Compacting')

  const done = turnAfter([[35_000, { type: 'message.complete', payload: { text: 'Done.', status: 'complete' } }]], running.state)
  await view.rerender(<TurnItem item={done.turn} />)
  expect(view.role('status')).toHaveLength(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('adds no separator for a status with no text', async () => {
  vi.useFakeTimers({ now: 1_000 })
  const running = turnAfter([[0, start], [0, { type: 'status.update', payload: { kind: 'status', text: '' } }]])
  const view = await render(<TurnItem item={running.turn} />)
  expect(view.textOf(view.role('status')[0]!)).toBe('Working · 1 s')
})

const HOST_MESSAGE = 'Rate limit reached for **claude** (429).\n  Try again in about a minute.'

it('ends a failed turn with the host’s message as it is, over unfolded tool rows', async () => {
  const failed = turnAfter([
    [0, start],
    [0, { type: 'tool.start', payload: { tool_id: 'a', name: 'terminal', context: 'first row' } }],
    [1, { type: 'tool.complete', payload: { tool_id: 'a', name: 'terminal' } }],
    [2, { type: 'message.complete', payload: { status: 'error', error: HOST_MESSAGE } }]
  ])
  const view = await render(<TurnItem item={failed.turn} />)
  const [alert] = view.role('alert')
  expect(view.textOf(alert!)).toBe(`The turn failed. ${HOST_MESSAGE}Copy error`)
  expect(view.buttons().map(node => view.textOf(node))).toEqual(['first row', 'Copy error'])
  expect(view.role('status')).toHaveLength(0)

  await view.press('Copy error')
  expect(view.copy).toHaveBeenCalledWith(HOST_MESSAGE)

  view.copy.mockRejectedValueOnce(new Error('no clipboard'))
  await view.press('Copy error')
  expect(view.textOf(view.button('Copy'))).toBe('Copy failed. Try again')
})

it('offers no copy when the host sent no message', async () => {
  const view = await render(<TurnItem item={{ kind: 'turn', id: 'turn', state: 'failed', rowIds: [], parts: [] }} />)
  expect(view.textOf(view.role('alert')[0]!)).toBe('The turn failed.')
  expect(view.buttons()).toHaveLength(0)
})

it('draws a plugin card’s caption and its text as plain text, ignoring Markdown', async () => {
  const text = 'Card **moved** to [Done](https://example.com).\n- `next`'
  const at = new Date(2026, 0, 1, 12, 44).getTime()
  const view = await render(<PluginCardItem item={{ kind: 'pluginCard', id: 'card:1', cardId: '1', pluginId: 'kanban', text, at }} />)
  const [caption, body] = view.find((_, type) => type === 'p')
  expect(view.textOf(caption!)).toMatch(/^kanban · plugin card · 12:44/)
  expect(view.textOf(body!)).toBe(text)
  expect(view.find((_, type) => ['a', 'strong', 'em', 'code', 'li'].includes(type))).toHaveLength(0)
})
