import { renderHook } from '@testing-library/react-native'
import { expect, it, vi } from 'vitest'
import type { TranscriptItem, TurnItem } from '../model'
import { useReplyAnnouncement } from './use-reply-announcement'

const user: TranscriptItem = { kind: 'user', id: 'u:1', ordinal: 0, text: 'Why?' }
const turn = (text: string, state: TurnItem['state'] = 'running', id = 'u:1/turn/0'): TurnItem => ({
  kind: 'turn', id, state, rowIds: [],
  parts: [{ kind: 'text', id: `${id}/text/0`, segment: 0, text, streaming: state === 'running' }]
})

async function mount(native: boolean, items: TranscriptItem[] = []) {
  const announce = vi.fn(async () => {})
  const hook = await renderHook(
    (next: TranscriptItem[]) => useReplyAnnouncement(next, native, announce),
    { initialProps: items }
  )
  return { announce, hook }
}

it('announces a reply once, when it is complete and not chunk by chunk', async () => {
  const { announce, hook } = await mount(true)
  await hook.rerender([user])
  for (const text of ['The', 'The upload', 'The upload is']) await hook.rerender([user, turn(text)])
  expect(hook.result.current).toBeUndefined()
  expect(announce).not.toHaveBeenCalled()

  const done = turn('The **upload** is [fixed](https://example.com).', 'complete')
  await hook.rerender([user, done])
  await hook.rerender([user, { ...done, rowIds: [2] }])
  expect(announce).toHaveBeenCalledExactlyOnceWith('The upload is fixed.')
  // Not the live region too: TalkBack would speak it twice.
  expect(hook.result.current).toBeUndefined()
})

it('announces a reply that started and completed within one batch', async () => {
  const { announce, hook } = await mount(true, [user])
  await hook.rerender([user, turn('Done.', 'complete')])
  expect(announce).toHaveBeenCalledExactlyOnceWith('Done.')
})

it('says the same reply again when it is another turn', async () => {
  const { hook } = await mount(false, [user])
  await hook.rerender([user, turn('Done.', 'complete')])
  const first = hook.result.current!
  await hook.rerender([user, turn('Done.', 'complete'), turn('Done.', 'complete', 'u:1/turn/1')])
  expect(hook.result.current!.seq).toBeGreaterThan(first.seq)
})

it('uses only the live region on desktop', async () => {
  const { announce, hook } = await mount(false, [user, turn('Wor')])
  await hook.rerender([user, turn('Working.', 'complete')])
  expect(hook.result.current?.text).toBe('Working.')
  expect(announce).not.toHaveBeenCalled()
})

it('says nothing of history: what a session opens with, or an earlier page', async () => {
  const { announce, hook } = await mount(true)
  const latest = turn('Latest.', 'complete')
  await hook.rerender([user, latest])
  const earlier: TranscriptItem = { ...user, id: 'u:0' }
  await hook.rerender([earlier, turn('Older.', 'complete', 'u:0/turn/0'), user, latest])
  expect(hook.result.current).toBeUndefined()
  expect(announce).not.toHaveBeenCalled()
})

it('does not announce a failed or interrupted reply', async () => {
  const { announce, hook } = await mount(true, [user, turn('Part')])
  await hook.rerender([user, turn('Part', 'failed')])
  await hook.rerender([user, turn('Part', 'interrupted')])
  expect(announce).not.toHaveBeenCalled()
})
