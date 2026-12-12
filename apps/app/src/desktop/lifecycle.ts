// Design 0002 §7.5, desktop: the connection runs while the app runs. `powerMonitor`'s `resume`
// (main, forwarded by the preload), the renderer's `online` and the window shown again wake it.
// `navigator.onLine` also feeds the session's connection bar (design 0005 §9).
import type { DesktopBridge } from '@xolo/data/ipc'
import type { Lifecycle } from '../state/lifecycle'

interface DesktopScope {
  bridge?: Pick<DesktopBridge, 'onResume'>
  window: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & {
    navigator: Pick<Navigator, 'onLine'>
  }
  document: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { visibilityState: string }
}

export function watchDesktopLifecycle(
  lifecycle: Pick<Lifecycle, 'wake' | 'network'>,
  scope: DesktopScope
): () => void {
  const wake = () => lifecycle.wake()
  const online = () => {
    lifecycle.network(true)
    wake()
  }
  const offline = () => lifecycle.network(false)
  const visibility = () => { if (scope.document.visibilityState === 'visible') wake() }
  lifecycle.network(scope.window.navigator.onLine)
  const offResume = scope.bridge?.onResume(wake)
  scope.window.addEventListener('online', online)
  scope.window.addEventListener('offline', offline)
  scope.document.addEventListener('visibilitychange', visibility)
  return () => {
    offResume?.()
    scope.window.removeEventListener('online', online)
    scope.window.removeEventListener('offline', offline)
    scope.document.removeEventListener('visibilitychange', visibility)
  }
}
