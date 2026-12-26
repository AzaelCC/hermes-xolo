// Main-process composition for the trusted runtime; call after app.whenReady().
import { net, safeStorage, shell } from 'electron'
import { createDesktopDocumentStore } from './document-store'
import { createDesktopHttpTransport } from './http-transport'
import { DesktopLoopbackReceiver } from './loopback-receiver'
import { createDesktopOfflineTranscriptBackend } from './offline-store'
import { createDesktopBrowserLauncher, desktopRandom } from './platform-adapters'
import { createDesktopSecretStore } from './secret-store'

export async function createDesktopAdapters(userData: string) {
  return {
    documents: createDesktopDocumentStore(userData),
    secrets: await createDesktopSecretStore(userData, safeStorage),
    offline: createDesktopOfflineTranscriptBackend(userData),
    loopback: new DesktopLoopbackReceiver(),
    http: createDesktopHttpTransport(net.request.bind(net)),
    browser: createDesktopBrowserLauncher(url => shell.openExternal(url)),
    random: desktopRandom
  }
}
