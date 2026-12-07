// Spike #22 Electron shell around the react-native-web build of apps/mobile. Throwaway code.
import { app, BrowserWindow, ipcMain, net, protocol, safeStorage, session, systemPreferences } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { signInWithBrowser } from './sign-in'

const webRoot = path.join(__dirname, 'web')
const autotest = process.env.XOLO_SPIKE_AUTOTEST === '1'
const richTest = process.env.XOLO_SPIKE_RICH === '1'

// app://xolo/ is a non-http origin: Hermes' WebSocket gate trusts it and leaves auth to the ticket.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }
])

const socketHeaders = new Map<string, Record<string, string>>()
const secretsFile = () => path.join(app.getPath('userData'), 'secrets.json')

async function readSecrets(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(secretsFile(), 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

app.whenReady().then(async () => {
  protocol.handle('app', request => {
    const { pathname } = new URL(request.url)
    const file = path.join(webRoot, pathname === '/' ? 'index.html' : decodeURIComponent(pathname))
    if (!file.startsWith(webRoot)) return new Response('forbidden', { status: 403 })
    return net.fetch(pathToFileURL(file).toString())
  })

  // Custom headers (e.g. Cloudflare Access) on the WebSocket upgrade, by URL prefix.
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders }
    for (const [prefix, extra] of socketHeaders) if (details.url.startsWith(prefix)) Object.assign(headers, extra)
    if (details.url.includes('/api/ws')) console.log(`[main] ws upgrade Origin=${headers.Origin ?? headers.origin ?? '(none)'}`)
    callback({ requestHeaders: headers })
  })

  ipcMain.handle('xolo:post', async (_e, url: string, headers: Record<string, string>, body?: string) => {
    const res = await net.fetch(url, { method: 'POST', headers, body })
    return { status: res.status, body: await res.text() }
  })
  ipcMain.handle('xolo:setSocketHeaders', (_e, prefix: string, headers: Record<string, string>) => {
    socketHeaders.set(prefix, headers)
  })
  ipcMain.handle('xolo:secretGet', async (_e, key: string) => {
    const stored = (await readSecrets())[key]
    return stored ? safeStorage.decryptString(Buffer.from(stored, 'base64')) : null
  })
  ipcMain.handle('xolo:secretSet', async (_e, key: string, value: string) => {
    const all = await readSecrets()
    all[key] = safeStorage.encryptString(value).toString('base64')
    await writeFile(secretsFile(), JSON.stringify(all), { mode: 0o600 })
  })
  ipcMain.handle('xolo:signIn', (_e, baseUrl: string, provider: string) =>
    signInWithBrowser(baseUrl, provider, line => console.log(`[main] ${line}`))
  )
  ipcMain.on('xolo:report', (_e, line: string) => {
    console.log(`[renderer] ${line}`)
    if (autotest && /REPLAY SCENARIO: /.test(line)) setTimeout(() => app.quit(), 500)
    if (richTest && /RICH CONTENT: /.test(line)) setTimeout(() => app.quit(), 500)
    const shot = process.env.XOLO_SPIKE_SHOT
    if (shot && /RICH: render checks/.test(line))
      void BrowserWindow.getAllWindows()[0]?.webContents.capturePage().then(img => writeFile(shot, img.toPNG()))
  })

  if (process.env.XOLO_SPIKE_VOICE_STATUS === '1') {
    // Item 6: is GPT-Live available on the saved host? The status answer holds flags and the model
    // name, not the key.
    const stored = (await readSecrets())['spike.host']
    if (!stored) throw new Error('no saved host')
    const host = JSON.parse(safeStorage.decryptString(Buffer.from(stored, 'base64'))) as { baseUrl: string; token: string }
    const res = await net.fetch(`${host.baseUrl.replace(/\/+$/, '')}/api/audio/voice-live/status`, {
      headers: { Authorization: `Bearer ${host.token}` }
    })
    console.log(`[voice] GET /api/audio/voice-live/status -> ${res.status} ${await res.text()}`)
    app.quit()
    return
  }

  if (process.env.XOLO_SPIKE_FILES === '1') {
    // Item 5 follow-up: can a remote client fetch a ::preview file? Prints statuses and field names
    // only, never file contents.
    const stored = (await readSecrets())['spike.host']
    if (!stored) throw new Error('no saved host')
    const host = JSON.parse(safeStorage.decryptString(Buffer.from(stored, 'base64'))) as { baseUrl: string; token: string }
    const base = host.baseUrl.replace(/\/+$/, '')
    const get = async (p: string) => {
      const res = await net.fetch(`${base}${p}`, { headers: { Authorization: `Bearer ${host.token}` } })
      const text = await res.text()
      let keys = ''
      try {
        keys = Object.keys(JSON.parse(text) as object).join(',')
      } catch {
        keys = '(not JSON)'
      }
      console.log(`[files] GET ${p.split('?')[0]} -> ${res.status} ${res.headers.get('content-type')} ${text.length} bytes; keys ${keys}`)
      return { status: res.status, text }
    }
    const list = await get('/api/files')
    if (list.status === 200) {
      const entries = (JSON.parse(list.text) as { entries?: Array<{ name?: string; path?: string; is_directory?: boolean; mime_type?: string }> }).entries ?? []
      console.log(`[files] root has ${entries.length} entries; entry fields ${Object.keys(entries[0] ?? {}).join(',')}`)
      const file = entries.find(e => e.is_directory === false && /text|html|json|markdown/.test(e.mime_type ?? ''))
      if (file) await get(`/api/files/read?path=${encodeURIComponent(file.path ?? file.name ?? '')}`)
    }
    app.quit()
    return
  }

  if (process.platform === 'darwin') {
    // Item 6: without macOS' microphone permission Chromium gets a silent track, not an error.
    let mic = systemPreferences.getMediaAccessStatus('microphone')
    if (mic === 'not-determined') mic = (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied'
    console.log(`[main] macOS microphone access: ${mic}`)
  }

  const win = new BrowserWindow({
    width: 900,
    height: 800,
    show: !autotest,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      // The rich content test times animation frames; Chromium pauses them in a covered window.
      backgroundThrottling: !richTest,
      // Item 6: the call's remote audio starts after an await, outside the click's user gesture.
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  win.webContents.on('console-message', e => console.log(`[console] ${e.message}`))
  await win.loadURL('app://xolo/')
  console.log(`[main] Electron ${process.versions.electron}, Chromium ${process.versions.chrome}, safeStorage ${safeStorage.isEncryptionAvailable()}`)
  if (autotest) setTimeout(() => { console.log('[main] autotest timeout'); app.quit() }, 30000)
  const dial = process.env.XOLO_SPIKE_DIAL
  if (dial) {
    // Item 3: dial like the gateway client does (subprotocols + one custom header via webRequest).
    socketHeaders.set(dial, { 'cf-access-token': 'spike-header-value' })
    await win.webContents.executeJavaScript(
      `new WebSocket(${JSON.stringify(dial)}, ['hermes-gateway-v1', 'hermes-gateway-ticket.spike']); 0`
    )
  }
})

app.on('window-all-closed', () => app.quit())
