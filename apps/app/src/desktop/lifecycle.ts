// Design 0002 §7.5, desktop: the connection runs while the app runs. `powerMonitor`'s `resume`
// (main, forwarded by the preload), the renderer's `online` and the window shown again wake it.
import type { DesktopBridge } from '@xolo/data/ipc'

interface DesktopScope {
  bridge?: Pick<DesktopBridge, 'onResume'>
  window: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
  document: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { visibilityState: string }
}

export function watchDesktopLifecycle(wake: () => void, scope: DesktopScope): () => void {
  const offResume = scope.bridge?.onResume(wake)
  const online = () => wake()
  const visibility = () => { if (scope.document.visibilityState === 'visible') wake() }
  scope.window.addEventListener('online', online)
  scope.document.addEventListener('visibilitychange', visibility)
  return () => {
    offResume?.()
    scope.window.removeEventListener('online', online)
    scope.document.removeEventListener('visibilitychange', visibility)
  }
}
