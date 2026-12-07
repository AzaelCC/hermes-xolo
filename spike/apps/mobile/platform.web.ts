// Desktop (react-native-web in Electron) side of the spike's platform interface. The renderer cannot
// make cross-origin HTTP calls to a host (Hermes' CORS admits only loopback pages) nor set WebSocket
// headers, so Electron main does both: HTTP over IPC, custom headers via webRequest.
import type { VoiceRtc } from './voice'

interface DesktopBridge {
  post(url: string, headers: Record<string, string>, body?: string): Promise<{ status: number; body: string }>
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

export const post = (url: string, headers: Record<string, string>, body?: string) => bridge().post(url, headers, body)

// Item 6: Chromium's WebRTC. The remote track needs an <audio> element to be heard.
export const voiceRtc: VoiceRtc = {
  createPeer: () => new RTCPeerConnection(),
  getMicrophone: constraints => navigator.mediaDevices.getUserMedia(constraints),
  playRemote: track => {
    // Kept in the document so it is not collected mid-call; play() failures are reported.
    const audio = document.createElement('audio')
    audio.autoplay = true
    audio.srcObject = new MediaStream([track])
    document.body.appendChild(audio)
    track.addEventListener('ended', () => audio.remove())
    audio.play().then(
      () => report('VOICE remote audio playing'),
      (error: unknown) => report(`VOICE remote audio play() failed: ${String(error)}`)
    )
  },
  listMicrophones: async () =>
    (await navigator.mediaDevices.enumerateDevices())
      .filter(d => d.kind === 'audioinput')
      .map(d => ({ id: d.deviceId, label: d.label || '(name hidden until mic permission)' })),
  meter: stream => {
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    context.createMediaStreamSource(stream).connect(analyser)
    const buffer = new Uint8Array(analyser.frequencyBinCount)
    // Highest peak since the last read.
    let peak = 0
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(buffer)
      for (const v of buffer) peak = Math.max(peak, Math.abs(v - 128))
    }, 50)
    stream.getTracks()[0]?.addEventListener('ended', () => {
      clearInterval(timer)
      void context.close()
    })
    return () => {
      const p = peak
      peak = 0
      return p
    }
  }
}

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
