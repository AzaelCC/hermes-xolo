import { act, render, screen, userEvent } from '@testing-library/react-native'
import { setStringAsync } from 'expo-clipboard'
import { Platform } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { ThemeProvider } from '../design/theme'
import type { SessionState } from '../state/session'
import type { TranscriptDomProps } from './dom/transcript-dom'
import type { TranscriptItem } from './model'
import { Transcript } from './transcript'

const dom = vi.hoisted(() => ({ props: undefined as TranscriptDomProps | undefined }))

vi.mock('./dom/transcript-dom', () => ({
  default: (props: TranscriptDomProps) => {
    dom.props = props
    return null
  }
}))
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn(async () => {}) }))
vi.mock('react-native-svg', async () => {
  const { View } = await import('react-native')
  return { default: View, Circle: () => null, Path: () => null }
})

const originalPlatform = Platform.OS

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  vi.clearAllMocks()
  vi.useRealTimers()
})

const items: TranscriptItem[] = [
  { kind: 'user', id: 'u:1', ordinal: 0, text: 'Run **it** again.' },
  {
    kind: 'turn', id: 'u:1/turn/0', state: 'complete', rowIds: [],
    parts: [
      { kind: 'reasoning', id: 'r', text: 'Hmm.', streaming: false },
      { kind: 'text', id: 't0', segment: 0, text: 'It **passed**.', streaming: false }
    ]
  }
]

async function mount() {
  Object.assign(Platform, { OS: 'ios' })
  vi.useFakeTimers()
  const state = { transcript: { items } } as unknown as SessionState
  const session = { subscribe: () => () => {}, getState: () => state }
  await render(<ThemeProvider><Transcript session={session} connected /></ThemeProvider>)
  await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  const show = (id: unknown) => act(async () => { await dom.props!.showMessageActions(id as string) })
  return { show, user: userEvent.setup({ advanceTimers: async ms => { await vi.advanceTimersByTimeAsync(ms) } }) }
}

it.each([
  ['a user’s message', 'u:1', 'Your message', 'Run **it** again.'],
  ['a reply', 'u:1/turn/0', 'Reply', 'It **passed**.']
])('opens the sheet for %s and copies its source', async (_, id, title, source) => {
  const test = await mount()
  await test.show(id)
  expect(screen.getByRole('header', { name: title })).toBeOnTheScreen()
  await test.user.press(screen.getByRole('button', { name: 'Copy' }))
  expect(setStringAsync).toHaveBeenCalledExactlyOnceWith(source)
  expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
})

it('lifts the message over the sheet as words, selectable', async () => {
  const test = await mount()
  await test.show('u:1/turn/0')
  expect(screen.getByText('It passed.')).toHaveProp('selectable', true)
  expect(screen.queryByText('Hmm.')).toBeNull()
})

it('brings the sheet back and says so when the copy fails', async () => {
  vi.mocked(setStringAsync).mockRejectedValueOnce(new Error('no clipboard'))
  const test = await mount()
  await test.show('u:1')
  await test.user.press(screen.getByRole('button', { name: 'Copy' }))
  expect(screen.getByText('Copy failed. Try again.')).toBeOnTheScreen()
})

it.each([['an id the session does not hold', 'u:9'], ['something that is not an id', { id: 'u:1' }]])(
  'opens nothing for %s', async (_, id) => {
    const test = await mount()
    await test.show(id)
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
  }
)
