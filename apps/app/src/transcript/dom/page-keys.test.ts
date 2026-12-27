import { expect, it, vi } from 'vitest'
import { pageScroll, type PageKey } from './page-keys'

const box = (scrollHeight = 20, clientHeight = 20, role: string | null = null) =>
  ({ scrollHeight, clientHeight, parentElement: null, getAttribute: () => role })
const transcript = { clientHeight: 400, scrollBy: vi.fn() }

function press(key: string, target: unknown = box(), extra: Partial<PageKey> = {}) {
  transcript.scrollBy.mockClear()
  const preventDefault = vi.fn()
  const taken = pageScroll({
    key, target, preventDefault, defaultPrevented: false,
    altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...extra
  }, transcript, () => true)
  expect(preventDefault).toHaveBeenCalledTimes(taken ? 1 : 0)
  return transcript.scrollBy.mock.calls[0]?.[0]
}

it('scrolls most of a page up and down, from a field with nothing to scroll', () => {
  expect(press('PageUp')).toEqual({ top: -360 })
  expect(press('PageDown')).toEqual({ top: 360 })
})

it('leaves the key to a field or a box that scrolls on its own, a dialog and a menu', () => {
  expect(press('PageUp', box(300, 100))).toBeUndefined()
  expect(press('PageUp', { ...box(), parentElement: box(300, 100) })).toBeUndefined()
  expect(press('PageUp', box(20, 20, 'dialog'))).toBeUndefined()
  expect(press('PageUp', box(20, 20, 'menu'))).toBeUndefined()
})

it('ignores other keys and chords', () => {
  expect(press('ArrowUp')).toBeUndefined()
  expect(press('PageUp', box(), { ctrlKey: true })).toBeUndefined()
  expect(press('PageUp', box(), { defaultPrevented: true })).toBeUndefined()
})
