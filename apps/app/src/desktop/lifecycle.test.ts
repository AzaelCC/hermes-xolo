import { expect, it, vi } from 'vitest'
import { watchDesktopLifecycle } from './lifecycle'

it('wakes on resume from sleep, online and the window shown again, until stopped', () => {
  const wake = vi.fn()
  let resume: (() => void) | undefined
  const offResume = vi.fn()
  const window = new EventTarget()
  const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
  const stop = watchDesktopLifecycle(wake, {
    bridge: { onResume: handler => { resume = handler; return offResume } },
    window,
    document
  })

  resume?.()
  window.dispatchEvent(new Event('online'))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(wake).toHaveBeenCalledTimes(2)
  document.visibilityState = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  expect(wake).toHaveBeenCalledTimes(3)

  stop()
  expect(offResume).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('online'))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(wake).toHaveBeenCalledTimes(3)
})

it('works without the bridge, outside the desktop app', () => {
  const wake = vi.fn()
  const window = new EventTarget()
  const stop = watchDesktopLifecycle(wake, { window, document: Object.assign(new EventTarget(), { visibilityState: 'visible' }) })
  window.dispatchEvent(new Event('online'))
  expect(wake).toHaveBeenCalledOnce()
  stop()
})
