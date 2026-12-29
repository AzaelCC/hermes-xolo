import { renderHook } from '@testing-library/react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { useFirstPaint } from './use-first-paint'

afterEach(() => { vi.unstubAllGlobals() })

/** The document's frames, run one at a time. */
function frames() {
  const waiting = new Map<number, () => void>()
  let last = 0
  vi.stubGlobal('window', {
    requestAnimationFrame(callback: () => void) {
      waiting.set(++last, callback)
      return last
    },
    cancelAnimationFrame(handle: number) { waiting.delete(handle) }
  })
  return () => {
    const due = [...waiting.values()]
    waiting.clear()
    for (const callback of due) callback()
  }
}

it('reports once, after the frame that drew the rows', async () => {
  const frame = frames()
  const first = vi.fn(async () => {})
  const next = vi.fn(async () => {})
  const { rerender } = await renderHook(
    ({ drawn, report }: { drawn: boolean; report: () => Promise<void> }) => useFirstPaint(drawn, report),
    { initialProps: { drawn: false, report: first } }
  )
  frame()
  frame()
  expect(first).not.toHaveBeenCalled()

  await rerender({ drawn: true, report: first })
  frame()
  // A new function with the next batch of props does not start the wait over.
  await rerender({ drawn: true, report: next })
  expect(next).not.toHaveBeenCalled()
  frame()
  expect(next).toHaveBeenCalledOnce()

  await rerender({ drawn: false, report: next })
  await rerender({ drawn: true, report: next })
  frame()
  frame()
  expect(next).toHaveBeenCalledOnce()
  expect(first).not.toHaveBeenCalled()
})
