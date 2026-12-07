// Electron main: serves the react-native-web build of @xolo/app from app://xolo in a sandboxed
// window. Design 0001 §7 adds the trusted half (HTTP, secrets, sign-in) here.
import { app, BrowserWindow, net, protocol } from 'electron'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { APP_ORIGIN, CONTENT_SECURITY_POLICY, resolveAppFile } from './app-protocol'

const webRoot = path.join(__dirname, 'web')

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }
])

async function openWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 1000,
    height: 760,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  // The app never navigates away from itself or opens windows; links open in the browser later.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => {
    if (!event.url.startsWith(`${APP_ORIGIN}/`)) event.preventDefault()
  })
  await win.loadURL(`${APP_ORIGIN}/`)
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

void app.whenReady().then(async () => {
  protocol.handle('app', async request => {
    const file = resolveAppFile(webRoot, request.url)
    if (!file) return new Response('Not found', { status: 404 })
    const response = await net.fetch(pathToFileURL(file).toString())
    const headers = new Headers(response.headers)
    headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY)
    return new Response(response.body, { status: response.status, headers })
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void openWindow()
  })
  await openWindow()
})
