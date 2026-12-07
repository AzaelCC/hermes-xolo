// Desktop (react-native-web in Electron) side of the spike's platform interface. The renderer cannot
// make cross-origin HTTP calls to a host (Hermes' CORS admits only loopback pages) nor set WebSocket
// headers, so Electron main does both: HTTP over IPC, custom headers via webRequest.
interface DesktopBridge {
  post(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }>
  setSocketHeaders(urlPrefix: string, headers: Record<string, string>): Promise<void>
  secretGet(key: string): Promise<string | null>
  secretSet(key: string, value: string): Promise<void>
  report(line: string): void
  autorun?: boolean
  rich?: boolean
  signIn(baseUrl: string, provider: string): Promise<string>
}

const bridge = (): DesktopBridge => {
  const b = (globalThis as { xoloDesktop?: DesktopBridge }).xoloDesktop
  if (!b) throw new Error('not running inside the Xolo Electron shell')
  return b
}

export const platformName = 'electron'

export const post = (url: string, headers: Record<string, string>) => bridge().post(url, headers)

export function openSocket(url: string, protocols: string[], headers: Record<string, string>): WebSocket {
  // Chromium's WebSocket cannot carry headers: prepareSocket() registered them with Electron main,
  // which adds them to the upgrade request by URL prefix.
  void headers
  return new WebSocket(url, protocols)
}

export const prepareSocket = (wsUrl: string, headers: Record<string, string>) => bridge().setSocketHeaders(wsUrl, headers)
export const secretGet = (key: string) => bridge().secretGet(key)
export const secretSet = (key: string, value: string) => bridge().secretSet(key, value)
export const report = (line: string) => (globalThis as { xoloDesktop?: DesktopBridge }).xoloDesktop?.report(line)
export const signIn = (baseUrl: string, provider: string) => bridge().signIn(baseUrl, provider)
export const autorun = () => (globalThis as { xoloDesktop?: DesktopBridge }).xoloDesktop?.autorun === true
export const richAutorun = () => (globalThis as { xoloDesktop?: DesktopBridge }).xoloDesktop?.rich === true
