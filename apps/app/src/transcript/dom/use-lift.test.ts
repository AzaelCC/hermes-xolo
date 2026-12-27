import { act, createElement, type RefObject } from 'react'
import { createRoot } from 'test-renderer'
import { expect, it, vi } from 'vitest'
import type { LiftRequest } from './lift'
import { useLift } from './use-lift'

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height })

it('moves the content to clear the sheet, without scrolling, and reports where the message shows', async () => {
  const content = { style: { transform: '' } }
  // As a browser would: the transform moves what is measured.
  const moved = () => Number(/translateY\((-?\d+)px\)/.exec(content.style.transform)?.[1] ?? 0)
  const bubble = { tagName: 'P', getBoundingClientRect: () => rect(200, 550 + moved(), 150, 50) }
  const message = {
    getAttribute: () => 'u:1',
    querySelector: () => bubble,
    querySelectorAll: () => [bubble]
  }
  const view = {
    scrollTop: 0, clientWidth: 390, clientHeight: 600,
    querySelectorAll: () => [message],
    getBoundingClientRect: () => rect(0, 100, 390, 600)
  }
  const scroller = { current: view } as unknown as RefObject<HTMLDivElement | null>
  const inner = { current: content } as unknown as RefObject<HTMLDivElement | null>
  const report = vi.fn(async () => {})
  function Probe({ lift }: { lift?: LiftRequest }) {
    useLift(scroller, inner, lift, report)
    return null
  }
  const root = createRoot()
  const show = (lift?: LiftRequest) => act(async () => { root.render(createElement(Probe, { lift })) })

  await show({ id: 'u:1', above: 400, below: 900 })
  expect(content.style.transform).toBe('translateY(-100px)')
  // A bubble takes no padding of its own.
  expect(report).toHaveBeenLastCalledWith('u:1', { x: 200, y: 350, width: 150, height: 50 })
  expect(view.scrollTop).toBe(0)
  // Drawn again, it neither moves further nor reports the same thing twice.
  await show({ id: 'u:1', above: 400, below: 900 })
  expect(content.style.transform).toBe('translateY(-100px)')
  expect(report).toHaveBeenCalledOnce()

  await show()
  expect(content.style.transform).toBe('')
  await act(async () => { root.unmount() })
})
