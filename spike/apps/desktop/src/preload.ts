// Sandboxed preload: the renderer's only door to the host and to secrets.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('xoloDesktop', {
  post: (url: string, headers: Record<string, string>) => ipcRenderer.invoke('xolo:post', url, headers),
  setSocketHeaders: (urlPrefix: string, headers: Record<string, string>) =>
    ipcRenderer.invoke('xolo:setSocketHeaders', urlPrefix, headers),
  secretGet: (key: string) => ipcRenderer.invoke('xolo:secretGet', key),
  secretSet: (key: string, value: string) => ipcRenderer.invoke('xolo:secretSet', key, value),
  report: (line: string) => ipcRenderer.send('xolo:report', line)
})
