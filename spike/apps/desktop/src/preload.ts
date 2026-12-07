// Sandboxed preload: the renderer's only door to the host and to secrets.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('xoloDesktop', {
  post: (url: string, headers: Record<string, string>, body?: string) => ipcRenderer.invoke('xolo:post', url, headers, body),
  setSocketHeaders: (urlPrefix: string, headers: Record<string, string>) =>
    ipcRenderer.invoke('xolo:setSocketHeaders', urlPrefix, headers),
  secretGet: (key: string) => ipcRenderer.invoke('xolo:secretGet', key),
  secretSet: (key: string, value: string) => ipcRenderer.invoke('xolo:secretSet', key, value),
  signIn: (baseUrl: string, provider: string) => ipcRenderer.invoke('xolo:signIn', baseUrl, provider),
  autorun: process.env.XOLO_SPIKE_AUTORUN === '1',
  rich: process.env.XOLO_SPIKE_RICH === '1',
  report: (line: string) => ipcRenderer.send('xolo:report', line)
})
