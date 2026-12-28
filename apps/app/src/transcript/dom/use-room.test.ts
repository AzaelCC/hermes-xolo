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

async function mount(total: number, covered: Covered | undefined) {
  const report = vi.fn(async () => {})
  const scroller = { current: { clientHeight: 500 } as HTMLDivElement }
  const list = { getTotalSize: () => total } as Virtualizer<HTMLDivElement, Element>
  const hook = await renderHook(() => useRoom(scroller, list, () => true, covered, report))
  return { report, tell: () => hook.result.current() }
}

it('reports the room under a short conversation, without its padding, once', async () => {
  const test = await mount(340, { top: 20, bottom: 20 })
  test.tell()
  expect(test.report.mock.calls).toEqual([[{ slack: 200, following: true, covered: 20 }]])
})

it('reports no room for a long conversation', async () => {
  const test = await mount(2000, { top: 0, bottom: 0 })
  expect(test.report).toHaveBeenCalledWith({ slack: 0, following: true, covered: 0 })
})

it('says nothing where the view is resized for the keyboard', async () => {
  const test = await mount(340, undefined)
  test.tell()
  expect(test.report).not.toHaveBeenCalled()
})
