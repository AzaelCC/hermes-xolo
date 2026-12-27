import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createLongPress, type Press } from './long-press'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** A target inside a message's text, and inside whichever of `within` selectors. */
function target({ message = 'u:1', text = true, within = [] as string[] } = {}): EventTarget {
  const holder = { getAttribute: () => message }
  const press = { closest: (selector: string) => (selector === '[data-message-id]' ? holder : null) }
  return {
    closest(selector: string) {
      if (selector === '[data-press]') return text ? press : null
      return selector.split(', ').some(part => within.includes(part)) ? {} : null
    }
  } as unknown as EventTarget
}

const press = (over: Partial<Press> = {}): Press =>
  ({ pointerType: 'touch', isPrimary: true, clientX: 50, clientY: 50, timeStamp: 1000, target: target(), ...over })

function selected(rect?: { left: number; right: number; top: number; bottom: number }) {
  const removeAllRanges = vi.fn()
  const value = {
    isCollapsed: rect === undefined,
    rangeCount: rect === undefined ? 0 : 1,
    getRangeAt: () => ({ getClientRects: () => [rect] }),
    removeAllRanges
  } as unknown as Selection
  return { value, removeAllRanges }
}

function setup(selection = selected()) {
  const open = vi.fn()
  return { open, selection, long: createLongPress({ open, selection: () => selection.value }) }
}

it('opens the message after 500 ms of holding still, and not before', () => {
  const { long, open, selection } = setup()
  long.down(press())
  vi.advanceTimersByTime(499)
  expect(open).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(open).toHaveBeenCalledExactlyOnceWith('u:1')
  // What the platform selected under the finger gives way to the sheet.
  expect(selection.removeAllRanges).toHaveBeenCalled()
})

it('is a tap, not a long press, when the finger lifts or the browser takes the gesture', () => {
  const { long, open } = setup()
  long.down(press())
  vi.advanceTimersByTime(200)
  long.release()
  vi.advanceTimersByTime(1000)
  expect(open).not.toHaveBeenCalled()
})

it('counts the hold from the finger’s own times, when a busy page heard of it late', () => {
  const { long, open } = setup()
  // The page took 700 ms to get to the finger landing, so the lift is already queued behind it: the
  // timer has only just started when it arrives.
  long.down(press({ timeStamp: 1000 }))
  vi.advanceTimersByTime(200)
  long.up(press({ timeStamp: 1900 }))
  expect(open).toHaveBeenCalledExactlyOnceWith('u:1')
  // The release is not also a tap, and the timer does not open the sheet again.
  const preventDefault = vi.fn()
  long.touchEnd({ preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1000)
  expect(open).toHaveBeenCalledOnce()
})

it('opens nothing on a lift after a shorter hold, or after the content moved under it', () => {
  const { long, open } = setup()
  long.down(press({ timeStamp: 1000 }))
  long.up(press({ timeStamp: 1499 }))
  long.down(press({ timeStamp: 3000 }))
  long.scrolled()
  long.up(press({ timeStamp: 3900 }))
  vi.advanceTimersByTime(1000)
  expect(open).not.toHaveBeenCalled()
})

it('forgives a small tremor and gives up on a finger that travels', () => {
  const { long, open } = setup()
  long.down(press())
  long.move(press({ clientX: 56, clientY: 55 }))
  vi.advanceTimersByTime(500)
  expect(open).toHaveBeenCalledOnce()
  long.down(press())
  long.move(press({ clientY: 70 }))
  vi.advanceTimersByTime(500)
  expect(open).toHaveBeenCalledOnce()
})

it('does not fire once the content scrolls, nor for the touch that stops a fling', () => {
  const { long, open } = setup()
  long.down(press())
  long.scrolled()
  vi.advanceTimersByTime(1000)
  long.scrolled()
  vi.advanceTimersByTime(50)
  long.down(press())
  vi.advanceTimersByTime(1000)
  expect(open).not.toHaveBeenCalled()
  // Once it has settled, holding works again.
  long.down(press())
  vi.advanceTimersByTime(500)
  expect(open).toHaveBeenCalledOnce()
})

it.each([
  ['a mouse button held', press({ pointerType: 'mouse' })],
  ['a second finger', press({ isPrimary: false })],
  ['outside a message’s text, such as a tool row', press({ target: target({ text: false }) })],
  ['on a link', press({ target: target({ within: ['a'] }) })],
  ['on a Copy button', press({ target: target({ within: ['button'] }) })],
  ['on code, which keeps its selection', press({ target: target({ within: ['pre'] }) })]
])('leaves alone %s', (_, pressed) => {
  const { long, open } = setup()
  long.down(pressed)
  vi.advanceTimersByTime(1000)
  expect(open).not.toHaveBeenCalled()
})

it('leaves a hold on selected text to the platform’s selection menu', () => {
  const { long, open, selection } = setup(selected({ left: 40, right: 90, top: 40, bottom: 60 }))
  const menu = { preventDefault: vi.fn() }
  long.down(press())
  long.contextMenu(menu)
  vi.advanceTimersByTime(1000)
  expect(open).not.toHaveBeenCalled()
  expect(menu.preventDefault).not.toHaveBeenCalled()
  expect(selection.removeAllRanges).not.toHaveBeenCalled()
  // Elsewhere on the message, the hold opens the sheet.
  long.down(press({ clientY: 200 }))
  vi.advanceTimersByTime(500)
  expect(open).toHaveBeenCalledOnce()
})

it('keeps the platform’s own menu away while a message is held, and only then', () => {
  const { long } = setup()
  const menu = { preventDefault: vi.fn() }
  long.down(press())
  long.contextMenu(menu)
  expect(menu.preventDefault).toHaveBeenCalledOnce()
  long.release()
  long.contextMenu(menu)
  expect(menu.preventDefault).toHaveBeenCalledOnce()
})

it('takes the click from the finger that held, so it cannot close the sheet it opened', () => {
  const { long } = setup()
  const lift = () => {
    const event = { preventDefault: vi.fn() }
    long.touchEnd(event)
    return event.preventDefault
  }
  long.down(press())
  vi.advanceTimersByTime(500)
  long.release()
  expect(lift()).toHaveBeenCalledOnce()
  // A tap stays a tap.
  long.down(press())
  long.release()
  expect(lift()).not.toHaveBeenCalled()
})
