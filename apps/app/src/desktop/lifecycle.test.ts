import { expect, it, vi } from 'vitest'
import { watchDesktopLifecycle } from './lifecycle'

const navigator = (onLine = true) => ({ navigator: { onLine } })
const lifecycle = () => ({ wake: vi.fn(), network: vi.fn(), shown: vi.fn() })

it('wakes on resume from sleep, online and the window shown again, until stopped', () => {
  const events = lifecycle()
  let resume: (() => void) | undefined
  const offResume = vi.fn()
  const window = Object.assign(new EventTarget(), navigator())
  const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
  const stop = watchDesktopLifecycle(events, {
    bridge: { onResume: handler => { resume = handler; return offResume } },
    window,
    document
  })

  resume?.()
  window.dispatchEvent(new Event('online'))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(events.wake).toHaveBeenCalledTimes(2)
  expect(events.network).toHaveBeenLastCalledWith(true)
  document.visibilityState = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  expect(events.wake).toHaveBeenCalledTimes(3)

  window.dispatchEvent(new Event('offline'))
  expect(events.network).toHaveBeenLastCalledWith(false)
  expect(events.wake).toHaveBeenCalledTimes(3)

  expect(events.shown.mock.calls).toEqual([[false], [false], [true]])

  stop()
  expect(offResume).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('online'))
  window.dispatchEvent(new Event('offline'))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(events.wake).toHaveBeenCalledTimes(3)
  expect(events.network).toHaveBeenCalledTimes(3)
})

it('reports the network it starts with, and works without the bridge', () => {
  const events = lifecycle()
  const window = Object.assign(new EventTarget(), navigator(false))
  const stop = watchDesktopLifecycle(events, {
    window, document: Object.assign(new EventTarget(), { visibilityState: 'visible' })
  })
  expect(events.network).toHaveBeenCalledExactlyOnceWith(false)
  window.dispatchEvent(new Event('online'))
  expect(events.wake).toHaveBeenCalledOnce()
  expect(events.network).toHaveBeenLastCalledWith(true)
  stop()
})
