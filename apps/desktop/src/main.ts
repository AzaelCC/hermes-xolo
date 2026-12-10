// Electron main: serves the react-native-web build of @xolo/app from app://xolo in a sandboxed
// window, and holds the trusted half (design 0001 §7): the AppApi and every host's HostApi, served
// to the renderer over IPC, and the socket headers added to its gateway upgrades.
import {
  app, BrowserWindow, ipcMain, net, powerMonitor, protocol, session,
  type IpcMainInvokeEvent, type WebContents
} from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createAppApi, IndexedSecretStore } from '@xolo/data'
import { serveAppApi, type AppApiHandler } from '@xolo/data/ipc'
import { createDesktopAdapters } from './adapters'
import { APP_ORIGIN, CONTENT_SECURITY_POLICY, isAppUrl, resolveAppFile } from './app-protocol'
import { AUTH_STATE_CHANNEL, CHANGE_CHANNEL, INVOKE_CHANNEL, RESUME_CHANNEL } from './channels'
import { SocketHeaderRegistry, upgradeHeaders } from './socket-headers'

const webRoot = path.join(__dirname, 'web')

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }
])

/** The app's windows, by webContents id: the only senders main answers and sends events to. */
const appContents = new Map<number, WebContents>()

function broadcast(channel: string, ...args: unknown[]): void {
  for (const contents of appContents.values()) {
    if (!contents.isDestroyed()) contents.send(channel, ...args)
  }
}

/** A call from the top frame of one of the app's windows, showing the app's own page. */
function fromApp(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  return appContents.get(event.sender.id) === event.sender && frame !== null &&
    frame === event.sender.mainFrame && isAppUrl(frame.url)
}

async function serveTrustedHalf(): Promise<void> {
  const adapters = await createDesktopAdapters(app.getPath('userData'))
  const secrets = new IndexedSecretStore({
    store: adapters.secrets,
    documents: adapters.documents,
    createInstall: () => ({ schema: 1, installId: randomUUID(), createdAt: Date.now() })
  })
  const sockets = new SocketHeaderRegistry()
  const api = createAppApi({
    documents: adapters.documents,
    secrets,
    adapters: {
      transport: adapters.http,
      receiver: adapters.loopback,
      browser: adapters.browser,
      random: adapters.random,
      registerSocketHeaders: (urlPrefix, headers) => sockets.register(urlPrefix, headers)
    },
    // Linux's basic_text backend keeps secrets in memory only (design 0002 §4.2).
    secretsPersist: adapters.secrets.persists
  })

  let handler: AppApiHandler | undefined
  serveAppApi(registered => { handler = registered }, api, {
    change: () => broadcast(CHANGE_CHANNEL),
    authState: (hostId, state) => broadcast(AUTH_STATE_CHANNEL, hostId, state)
  })
  ipcMain.handle(INVOKE_CHANNEL, (event, method: unknown, args: unknown) => {
    // The proxy turns any rejection into a fixed error, so this message never reaches a screen.
    if (!fromApp(event) || !handler) throw new Error('Refused')
    return handler(method, args)
  })

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: upgradeHeaders(sockets, details, id => appContents.has(id)) })
  })
  // Design 0002 §7.5: the renderer calls wake() on resume from sleep.
  powerMonitor.on('resume', () => broadcast(RESUME_CHANNEL))
}

async function openWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  const contents = win.webContents
  const id = contents.id
  appContents.set(id, contents)
  contents.once('destroyed', () => { appContents.delete(id) })
  // The app never navigates away from itself or opens windows; links open in the browser later.
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => {
    if (!event.url.startsWith(`${APP_ORIGIN}/`)) event.preventDefault()
  })
  await win.loadURL(`${APP_ORIGIN}/`)
  if (process.env.XOLO_SHOTS) await takeShots(win, process.env.XOLO_SHOTS)
}

// Spike #3 prototype only: screenshots of the restyled screens in both themes, switching the theme
// live (checklist item 2) and tabbing once on each screen to show the focus ring (item 5).
async function takeShots(win: BrowserWindow, dir: string): Promise<void> {
  const { nativeTheme } = await import('electron')
  const fs = await import('node:fs/promises')
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  const pages: Array<[string, string, number]> = [
    ['sessions', '/sessions/demo', 2],
    ['session', '/sessions/demo/s1', 13],
    ['add-host', '/add-host', 4]
  ]
  for (const [name, route, tabs] of pages) {
    await win.loadURL(`${APP_ORIGIN}${route}`)
    await wait(2500)
    if (name === 'session') {
      const html = await win.webContents.executeJavaScript(`[...document.querySelectorAll('.xolo-transcript article > div > *')].map(e => e.getBoundingClientRect().height + ' ' + e.outerHTML.slice(0, 300)).join('\\n\\n')`) as string
      await fs.writeFile(path.join(dir, 'session-dom.txt'), html)
      const colours = await win.webContents.executeJavaScript(`(() => { const t = document.querySelector('.xolo-transcript'); const outside = new Set([...document.querySelectorAll('div')].filter(d => !t.contains(d)).map(d => getComputedStyle(d).backgroundColor)); return JSON.stringify({ transcript: getComputedStyle(t).backgroundColor, outside: [...outside] }) })()`) as string
      await fs.writeFile(path.join(dir, 'session-colours.json'), colours)
      if (process.env.XOLO_COLOURS_ONLY) { app.quit(); return }
    }
    for (const scheme of ['light', 'dark'] as const) {
      nativeTheme.themeSource = scheme
      await wait(800)
      await fs.writeFile(path.join(dir, `electron-${name}-${scheme}.png`), (await win.webContents.capturePage()).toPNG())
    }
    nativeTheme.themeSource = 'light'
    if (tabs) {
      app.focus({ steal: true })
      win.focus()
      win.webContents.focus()
      if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3')
    }
    for (let i = 0; i < tabs; i++) {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      }
      await wait(150)
    }
    if (tabs) {
      await wait(400)
      await fs.writeFile(path.join(dir, `electron-${name}-focus.png`), (await win.webContents.capturePage()).toPNG())
      const walk: string[] = []
      for (let i = 0; i < 40; i++) {
        for (const type of ['rawKeyDown', 'keyUp']) {
          await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
        }
        await wait(120)
        walk.push(await win.webContents.executeJavaScript(`(() => { const e = document.activeElement; if (!e || e === document.body) return 'BODY'; const c = getComputedStyle(e); const label = e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent.trim().slice(0, 40); const ring = c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2; return [e.tagName, JSON.stringify(label), e.matches(':focus-visible') ? 'focus-visible' : 'no-fv', ring ? 'RING ' + c.outlineColor : 'no-ring', 'border ' + c.borderTopColor + ' ' + c.borderTopWidth, 'shadow ' + c.boxShadow].join(' | ') })()`) as string)
      }
      await fs.writeFile(path.join(dir, `${name}-walk.txt`), walk.join('\n'))
      if (name === 'session') {
        await win.webContents.executeJavaScript(`document.querySelector('textarea').focus()`)
        await wait(400)
        await fs.writeFile(path.join(dir, 'electron-session-composer-focus.png'), (await win.webContents.capturePage()).toPNG())
      }
    }
  }
  app.quit()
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
  await serveTrustedHalf()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void openWindow()
  })
  await openWindow()
})
