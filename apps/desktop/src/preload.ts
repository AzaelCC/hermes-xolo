// The renderer's only door to main. Sandboxed: it may use contextBridge and ipcRenderer only.
import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('xoloDesktop', {
  // The platform comes from here, never from the user agent (AGENTS.md, Rules).
  platform: process.platform
})
