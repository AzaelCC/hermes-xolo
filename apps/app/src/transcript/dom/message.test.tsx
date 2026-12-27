import { act, useEffect } from 'react'
import { createRoot } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { clockTime } from '../message-actions'
import type { TurnItem, UserItem } from '../model'
import { Message, MessageActionsContext } from './message'
import { RowContext, createOpenStore } from './row-state'
import { TranscriptRow } from './transcript-row'
import { useHover } from './use-hover'

afterEach(() => { vi.unstubAllGlobals() })

const at = new Date(2026, 0, 1, 12, 43).getTime()
const user: UserItem = { kind: 'user', id: 'u:1', ordinal: 0, text: 'Run it again.', at }
const turn: TurnItem = {
  kind: 'turn', id: 'u:1/turn/0', state: 'complete', rowIds: [], at,
  parts: [
    { kind: 'reasoning', id: 'r', text: 'Hmm.', streaming: false },
    { kind: 'text', id: 't0', segment: 0, text: 'It **passed**.', streaming: false },
    { kind: 'text', id: 't1', segment: 1, text: 'Twice.', streaming: false }
  ]
}

/** The `(hover: hover)` media query, which a test can change as a trackpad being joined would. */
function stubMedia(initial: boolean) {
  const listeners = new Set<() => void>()
  let matches = initial
  const queries: string[] = []
  vi.stubGlobal('window', {
    matchMedia(query: string) {
      queries.push(query)
      return {
        get matches() { return matches },
        addEventListener: (_: string, listener: () => void) => { listeners.add(listener) },
        removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener) }
      }
    }
  })
  return {
    queries, listeners,
    async set(next: boolean) {
      await act(async () => {
        matches = next
        listeners.forEach(listener => listener())
      })
    }
  }
}

async function render(item: UserItem | TurnItem, copy = vi.fn(async () => {})) {
  const show = vi.fn(async () => {})
  function Live() {
    const hover = useHover()
    return (
      <RowContext value={{ open: createOpenStore(), copy }}>
        <MessageActionsContext value={{ hover, showMessageActions: show }}>
          <Message item={item}><p>body</p></Message>
        </MessageActionsContext>
      </RowContext>
    )
  }
  const root = createRoot({ textComponentTypes: ['button', 'span', 'p', 'time'] })
  await act(async () => root.render(<Live />))
  const all = (type: string) => root.container.queryAll(node => node.type === type)
  const named = (name: string) => all('button').find(node => node.props['aria-label'] === name)
  const hidden = () => all('button').find(node => node.children.includes('Message actions'))!
  const press = (node: ReturnType<typeof named>) =>
    act(async () => { (node!.props.onClick as () => void)() })
  return { root, all, named, hidden, press, show, copy }
}

it('shows the row where (hover: hover) matches, and follows the query as it changes', async () => {
  const media = stubMedia(false)
  const view = await render(user)
  expect(media.queries).toContain('(hover: hover)')
  expect(view.named('Copy')).toBeUndefined()
  // An iPad that gains a trackpad.
  await media.set(true)
  expect(view.named('Copy')).toBeDefined()
  expect(view.all('time')[0]!.children).toEqual([clockTime(at)])
  await media.set(false)
  expect(view.named('Copy')).toBeUndefined()
  await act(async () => view.root.unmount())
  expect(media.listeners.size).toBe(0)
})

it('keeps the row’s button in the tab order, named and with a tooltip, and the hidden one out of it', async () => {
  stubMedia(true)
  const view = await render(user)
  expect(view.named('Copy')!.props.title).toBe('Copy')
  expect(view.named('Copy')!.props.tabIndex).toBeUndefined()
  expect(view.hidden().props.tabIndex).toBe(-1)
})

it('ends each message with a Message actions button that opens the sheet', async () => {
  stubMedia(false)
  const view = await render(turn)
  // With no row, it is the keyboard's way too.
  expect(view.hidden().props.tabIndex).toBe(0)
  await view.press(view.hidden())
  expect(view.show).toHaveBeenCalledExactlyOnceWith('u:1/turn/0')
})

it.each([
  ['a user’s message: its text', user, 'Run it again.'],
  ['a reply: its Markdown, without reasoning', turn, 'It **passed**.\n\nTwice.']
])('copies from the row %s', async (_, item, expected) => {
  stubMedia(true)
  const view = await render(item)
  await view.press(view.named('Copy'))
  expect(view.copy).toHaveBeenCalledExactlyOnceWith(expected)
})

it('says so in the row when the copy fails', async () => {
  stubMedia(true)
  const view = await render(user, vi.fn(async () => { throw new Error('no clipboard') }))
  await view.press(view.named('Copy'))
  expect(view.all('span').some(node => node.children.includes('Copy failed. Try again'))).toBe(true)
})

it('gives no actions to a turn that has written nothing', async () => {
  stubMedia(true)
  const view = await render({ ...turn, parts: turn.parts.slice(0, 1) })
  expect(view.all('button')).toHaveLength(0)
})

it('marks the text a long press answers to: the bubble and the reply, not the work', async () => {
  stubMedia(false)
  for (const [item, expected] of [[user, 1], [turn, 2]] as const) {
    const root = createRoot({ textComponentTypes: ['button', 'span', 'p', 'time', 'pre'] })
    await act(async () => root.render(<TranscriptRow item={item} />))
    expect(root.container.queryAll(node => typeof node.type === 'string' && 'data-press' in node.props))
      .toHaveLength(expected)
  }
})

it('keeps the turn mounted when it writes its first text, so focus in it stays', async () => {
  stubMedia(true)
  const mounted = vi.fn()
  function Work() {
    useEffect(() => { mounted() }, [])
    return <button type="button">Copy code</button>
  }
  const root = createRoot({ textComponentTypes: ['button', 'span', 'time'] })
  const draw = (item: TurnItem) => act(async () => root.render(<Message item={item}><Work /></Message>))
  await draw({ ...turn, parts: turn.parts.slice(0, 1) })
  await draw(turn)
  expect(mounted).toHaveBeenCalledOnce()
})
