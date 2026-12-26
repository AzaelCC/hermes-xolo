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
import { createHostFiles, type HostFiles, type HostId } from '@xolo/hermes-client/host'
import { serveHostFiles, type HostFilesHandler } from '@xolo/hermes-client/ipc'
import windowIcon from '../assets/icon.png'
import { createDesktopAdapters } from './adapters'
import { APP_ORIGIN, CONTENT_SECURITY_POLICY, isAppUrl, resolveAppFile } from './app-protocol'
import {
  AUTH_STATE_CHANNEL, CHANGE_CHANNEL, INVOKE_CHANNEL, OPEN_LINK_CHANNEL, REGISTER_PREVIEW_CHANNEL,
  RELEASE_PREVIEW_CHANNEL, RESUME_CHANNEL
} from './channels'
import { parseWalkRoutes, walkExitCode, withTimeout } from './keyboard-walk'
import { keyboardWalk } from './keyboard-walk-driver'
import { openSafeLink } from './open-link'
import { createPreviewPages, previewResponse } from './preview-protocol'
import { SocketHeaderRegistry, upgradeHeaders } from './socket-headers'

const webRoot = path.join(__dirname, 'web')

/** One route costs seconds; past this per route, a stuck page fails the command rather than hanging it. */
const WALK_ROUTE_TIMEOUT_MS = 60_000

/** `keyboard-walk` sets this: the routes to walk before quitting. Unset starts the app as before. */
const walkRoutes = parseWalkRoutes(process.env.XOLO_KEYBOARD_WALK)

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  // A preview page gets an origin and relative URLs (`standard`), and the secure-context APIs the
  // same page has on mobile from `srcdoc` (`secure`). Nothing more: no policy to bypass, nothing
  // fetches the scheme across origins, and it has no service workers, streams or extensions.
  { scheme: 'xolo-preview', privileges: { standard: true, secure: true } }
])

/** The app's windows, by webContents id: the only senders main answers and sends events to. */
const appContents = new Map<number, WebContents>()

/** The `::preview` pages the renderer registered; main serves them from `xolo-preview` (design 0005 §6.7). */
const previews = createPreviewPages()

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
    secretsPersist: adapters.secrets.persists,
    offline: adapters.offline
  })

  let handler: AppApiHandler | undefined
  serveAppApi(registered => { handler = registered }, api, {
    change: () => broadcast(CHANGE_CHANNEL),
    authState: (hostId, state) => broadcast(AUTH_STATE_CHANNEL, hostId, state)
  })
  // Host files run in main beside the sessions: the bearer stays here, and every argument of a
  // renderer's call is checked by serveHostFiles before a HostFiles sees it (design 0005 §8.1).
  const filesByHost = new Map<HostId, HostFiles>()
  // A sign-out, an expired session, a removal or Reset Xolo must not leave file bytes in memory.
  api.onAuthState((hostId, state) => { if (state.kind !== 'signedIn') filesByHost.delete(hostId) })
  let filesHandler: HostFilesHandler | undefined
  serveHostFiles(registered => { filesHandler = registered }, {
    get: async hostId => {
      const existing = filesByHost.get(hostId)
      if (existing) return existing
      // Only a host the app knows gets one: an id from the renderer is not a reason to build.
      const host = (await api.hosts.list()).find(candidate => candidate.id === hostId)
      if (!host) return undefined
      // Another call may have built it while the list loaded.
      const built = filesByHost.get(hostId)
      if (built) return built
      const files = createHostFiles(api.host(hostId))
      filesByHost.set(hostId, files)
      return files
    }
  })
  ipcMain.handle(INVOKE_CHANNEL, (event, method: unknown, args: unknown) => {
    // The proxy turns any rejection into a fixed error, so this message never reaches a screen.
    if (!fromApp(event)) throw new Error('Refused')
    // `files` carries one HostFiles call: `[hostId, method, args]`.
    if (method === 'files') {
      if (!filesHandler) throw new Error('Refused')
      const [hostId, filesMethod, filesArgs] = Array.isArray(args) && args.length === 3 ? args : []
      return filesHandler(hostId, filesMethod, filesArgs)
    }
    if (!handler) throw new Error('Refused')
    return handler(method, args)
  })

  // The registry behind `xolo-preview` answers only the app's own top frame, and checks the page
  // itself: the renderer is where agent-written content lives (design 0005 §6.7).
  ipcMain.handle(REGISTER_PREVIEW_CHANNEL, (event, html: unknown) => {
    if (!fromApp(event)) throw new Error('Refused')
    return previews.register(event.sender.id, html)
  })
  ipcMain.handle(RELEASE_PREVIEW_CHANNEL, (event, url: unknown) => {
    if (!fromApp(event)) throw new Error('Refused')
    previews.release(url)
  })

  // A link the transcript's reader clicked. The renderer draws agent-written Markdown, so main
  // checks the scheme again before the system opens it (design 0005 §6.6).
  ipcMain.handle(OPEN_LINK_CHANNEL, (event, url: unknown) => {
    if (!fromApp(event)) throw new Error('Refused')
    openSafeLink(adapters.browser, url)
  })

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: upgradeHeaders(sockets, details, id => appContents.has(id)) })
  })
  // Design 0002 §7.5: the renderer calls wake() on resume from sleep.
  powerMonitor.on('resume', () => broadcast(RESUME_CHANNEL))
}

async function openWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 1000,
    height: 760,
    // Windows and Linux draw it in the title bar and the task switcher; macOS takes the app's own
    // icon, so it ignores this. The mark's render of issue #45, emitted beside main by esbuild.
    icon: path.join(__dirname, windowIcon),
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
  // A renderer that reloads, crashes or closes can no longer release its preview pages, so main
  // drops them: a page must not outlive the frame that registered it (design 0005 §6.7).
  const forgetPreviews = () => { previews.releaseAll(id) }
  contents.once('destroyed', () => {
    appContents.delete(id)
    forgetPreviews()
  })
  contents.on('render-process-gone', forgetPreviews)
  // Only a committed main-frame navigation (a reload included) replaces the document that owned
  // the pages. `will-navigate` cancels a click on an external link after `did-start-navigation`,
  // so that earlier event would drop live pages while their frames are still showing.
  contents.on('did-navigate', forgetPreviews)
  // The app never navigates away from itself or opens windows; links open in the browser later.
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => {
    if (!event.url.startsWith(`${APP_ORIGIN}/`)) event.preventDefault()
  })
  await win.loadURL(`${APP_ORIGIN}/`)
  return win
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
  // A registered page, served for as long as its frame or its full-screen view is open. It carries
  // no policy: the app's `script-src 'self'` would stop the page's own scripts (design 0005 §6.7).
  protocol.handle('xolo-preview', request => previewResponse(previews, request.url))
  await serveTrustedHalf()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void openWindow()
  })
  const win = await openWindow()
  if (walkRoutes.length > 0) {
    try {
      const report = await withTimeout(
        keyboardWalk(win, walkRoutes), WALK_ROUTE_TIMEOUT_MS * walkRoutes.length
      )
      process.stdout.write(`${report.text}\n`)
      app.exit(walkExitCode(report))
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  }
})
