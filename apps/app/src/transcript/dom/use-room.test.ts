import type { Virtualizer } from '@tanstack/react-virtual'
import { renderHook } from '@testing-library/react-native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Covered } from '../keyboard-room'
import { useRoom } from './use-room'

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (frame: () => void) => { frame(); return 0 })
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => { vi.unstubAllGlobals() })

async function mount(total: number, covered: Covered | undefined, following = () => true, endRoom = 0) {
  const report = vi.fn(async () => {})
  const scroller = { current: { clientHeight: 500 } as HTMLDivElement }
  const list = { getTotalSize: () => total } as Virtualizer<HTMLDivElement, Element>
  const hook = await renderHook(() => useRoom(scroller, list, following, covered, endRoom, report))
  return { report, scrolled: () => hook.result.current() }
}

it('reports the room under a short conversation, without its padding, once', async () => {
  const test = await mount(340, { top: 20, bottom: 20 })
  expect(test.report.mock.calls).toEqual([[{ slack: 200, following: true, covered: 20 }]])
})

it('does not count what the activity bar covers as room', async () => {
  const test = await mount(340, { top: 20, bottom: 20 }, () => true, 36)
  expect(test.report.mock.calls).toEqual([[{ slack: 164, following: true, covered: 20 }]])
})

it('reports once the scrolling is over, and only what changed', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let atEnd = true
  const test = await mount(340, { top: 0, bottom: 0 }, () => atEnd)
  test.report.mockClear()
  atEnd = false
  test.scrolled()
  vi.advanceTimersByTime(100)
  test.scrolled()
  vi.advanceTimersByTime(149)
  expect(test.report).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(test.report.mock.calls).toEqual([[{ slack: 160, following: false, covered: 0 }]])
  test.scrolled()
  vi.advanceTimersByTime(150)
  expect(test.report).toHaveBeenCalledTimes(1)
  vi.useRealTimers()
})

it('reports no room for a long conversation', async () => {
  const test = await mount(2000, { top: 0, bottom: 0 })
  expect(test.report).toHaveBeenCalledWith({ slack: 0, following: true, covered: 0 })
})

it('says nothing where the view is resized for the keyboard', async () => {
  const test = await mount(340, undefined)
  test.scrolled()
  expect(test.report).not.toHaveBeenCalled()
})
