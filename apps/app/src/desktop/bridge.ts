// Design 0001 §7.2: on desktop the renderer's AppApi is a proxy over the bridge the preload exposes
// as `window.xoloDesktop`; the trusted half runs in Electron main.
import type { AppApi } from '@xolo/data'
import { createAppApiProxy, type DesktopBridge } from '@xolo/data/ipc'

const FUNCTIONS = ['invoke', 'onChange', 'onAuthState', 'onResume'] as const

/** The preload's bridge, or undefined outside the desktop app (mobile, or a plain browser). */
export function readDesktopBridge(scope: object = globalThis): DesktopBridge | undefined {
  const candidate: unknown = (scope as { xoloDesktop?: unknown }).xoloDesktop
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const bridge = candidate as Record<string, unknown>
  if (typeof bridge.platform !== 'string' || !FUNCTIONS.every(name => typeof bridge[name] === 'function')) {
    return undefined
  }
  return candidate as DesktopBridge
}

/** The desktop renderer's AppApi, or undefined outside the desktop app. */
export function desktopAppApi(scope?: object): AppApi | undefined {
  const bridge = readDesktopBridge(scope)
  return bridge ? createAppApiProxy(bridge) : undefined
}
