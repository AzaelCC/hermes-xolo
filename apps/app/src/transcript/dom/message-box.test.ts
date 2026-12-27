import { act, createElement, type RefObject } from 'react'
import { createRoot } from 'test-renderer'
import { expect, it, vi } from 'vitest'
import { messageBox } from './message-box'
import { useMessageBox } from './use-message-box'

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height })

/** A scroller 100 down the page holding one message of these parts. */
function scrollerWith(bubble: boolean, ...parts: ReturnType<typeof rect>[]) {
  const message = {
    getAttribute: () => 'u:1',
    querySelector: () => (bubble ? {} : null),
    querySelectorAll: () => parts.map(part => ({ getBoundingClientRect: () => part }))
  }
  return {
    scrollTop: 0,
    clientHeight: 600,
    querySelectorAll: () => [message],
    getBoundingClientRect: () => rect(0, 100, 390, 600)
  } as unknown as HTMLDivElement
}

it('boxes a bubble as it is, and a reply’s text from first to last with room around it', () => {
  expect(messageBox(scrollerWith(true, rect(200, 550, 150, 50)), 'u:1')).toEqual({ x: 200, y: 450, width: 150, height: 50, view: 600 })
  expect(messageBox(scrollerWith(false, rect(16, 120, 300, 40), rect(16, 200, 358, 60)), 'u:1'))
    .toEqual({ x: 8, y: 12, width: 374, height: 156, view: 600 })
  expect(messageBox(scrollerWith(true, rect(0, 0, 1, 1)), 'u:9')).toBeNull()
})

it('says where the lifted message is, once for each place, and moves and scrolls nothing', async () => {
  const view = scrollerWith(true, rect(200, 550, 150, 50))
  const scroller = { current: view } as RefObject<HTMLDivElement | null>
  const report = vi.fn(async () => {})
  function Probe({ lifted }: { lifted?: string }) {
    useMessageBox(scroller, lifted, report)
    return null
  }
  const root = createRoot()
  const show = (lifted?: string) => act(async () => { root.render(createElement(Probe, { lifted })) })

  await show()
  expect(report).not.toHaveBeenCalled()
  await show('u:1')
  await show('u:1')
  expect(report).toHaveBeenCalledExactlyOnceWith('u:1', { x: 200, y: 450, width: 150, height: 50, view: 600 })
  expect(view.scrollTop).toBe(0)
  // Opened again, it says it again.
  await show()
  await show('u:1')
  expect(report).toHaveBeenCalledTimes(2)
  await act(async () => { root.unmount() })
})
