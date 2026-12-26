// The renderer's only door to main (design 0001 §7.2). Sandboxed: it may use contextBridge and
// ipcRenderer only, and it exposes the bridge and nothing else.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DesktopBridge } from '@xolo/data/ipc'
import {
  AUTH_STATE_CHANNEL, CHANGE_CHANNEL, INVOKE_CHANNEL, OPEN_LINK_CHANNEL, REGISTER_PREVIEW_CHANNEL,
  RELEASE_PREVIEW_CHANNEL, RESUME_CHANNEL
} from './channels'

/** Subscribes to one channel; the handler never receives Electron's event, which reaches into ipcRenderer. */
function listen<Args extends unknown[]>(channel: string, handler: (...args: Args) => void): () => void {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]) => { handler(...(args as Args)) }
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

const bridge: DesktopBridge = {
  // The platform comes from here, never from the user agent (AGENTS.md, Rules).
  platform: process.platform,
  invoke: (method, args) => ipcRenderer.invoke(INVOKE_CHANNEL, method, args),
  onChange: handler => listen(CHANGE_CHANNEL, () => handler()),
  onAuthState: handler => listen<[unknown, unknown]>(AUTH_STATE_CHANNEL, (hostId, state) => handler(hostId, state)),
  onResume: handler => listen(RESUME_CHANNEL, () => handler()),
  registerPreview: html => ipcRenderer.invoke(REGISTER_PREVIEW_CHANNEL, html),
  releasePreview: url => ipcRenderer.invoke(RELEASE_PREVIEW_CHANNEL, url),
  openLink: url => ipcRenderer.invoke(OPEN_LINK_CHANNEL, url)
}

contextBridge.exposeInMainWorld('xoloDesktop', bridge)
