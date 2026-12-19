import { renderHook } from '@testing-library/react-native'
import { expect, it, vi } from 'vitest'
import type { TranscriptFeed } from '../feed'
import type { TranscriptItem } from '../model'
import { useFeed } from './use-feed'

const first: TranscriptItem = { kind: 'user', id: 'u:1', ordinal: 0, text: 'Before the gap' }
const second: TranscriptItem = { kind: 'user', id: 'u:2', ordinal: 1, text: 'After the gap' }

it('keeps the visible items until a reset arrives after a skipped batch', async () => {
  const requestReset = vi.fn(async () => {})
  const { result, rerender } = await renderHook(
    ({ feed }: { feed?: TranscriptFeed }) => useFeed(feed, requestReset),
    { initialProps: {} }
  )

  expect(result.current.items).toEqual([])
  expect(requestReset).not.toHaveBeenCalled()
  await rerender({ feed: { seq: 1, reset: [first] } })
  await rerender({ feed: { seq: 1, reset: [{ ...first }] } })
  expect(result.current.items[0]).toBe(first)
  expect(requestReset).not.toHaveBeenCalled()

  await rerender({ feed: { seq: 3, upsert: [second] } })
  await rerender({ feed: { seq: 4, upsert: [second] } })
  expect(requestReset).toHaveBeenCalledOnce()
  expect(result.current.items).toEqual([first])

  await rerender({ feed: { seq: 5, reset: [first, second] } })
  expect(result.current.items).toEqual([first, second])
  await rerender({ feed: { seq: 6, remove: [first.id] } })
  expect(result.current.items).toEqual([second])
})

it('asks again after a failed reset request and accepts only a reset', async () => {
  const requestReset = vi.fn(async () => {}).mockRejectedValueOnce(new Error('Bridge unavailable'))
  const { result, rerender } = await renderHook(
    ({ feed }: { feed: TranscriptFeed }) => useFeed(feed, requestReset),
    { initialProps: { feed: { seq: 1, reset: [first] } } }
  )

  await rerender({ feed: { seq: 3, upsert: [second] } })
  await rerender({ feed: { seq: 2, upsert: [second] } })
  expect(requestReset).toHaveBeenCalledTimes(2)
  expect(result.current.items).toEqual([first])

  await rerender({ feed: { seq: 4, reset: [second] } })
  expect(result.current.items).toEqual([second])
})
