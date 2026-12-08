import { createHash, randomBytes } from 'node:crypto'
import type { BrowserLauncher, Random } from '@xolo/hermes-client/host'

export const desktopRandom: Random = {
  bytes: n => new Uint8Array(randomBytes(n)),
  sha256: async data => new Uint8Array(createHash('sha256').update(data).digest())
}

export function createDesktopBrowserLauncher(openExternal: (url: string) => Promise<void>): BrowserLauncher {
  return {
    open(url) {
      // BrowserLauncher is fire-and-forget; a failed launch still leaves the flow's timeout active.
      void openExternal(url).catch(() => undefined)
    },
    close() { /* The system browser has no in-app tab to dismiss. */ }
  }
}
