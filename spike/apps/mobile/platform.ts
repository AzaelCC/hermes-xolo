// Native (iOS, Android) side of the spike's platform interface.
import { signInWithLoopback } from '@xolo/probe/loopback-sign-in'
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import LoopbackReceiver from './modules/loopback-receiver'
import { PermissionsAndroid, Platform } from 'react-native'
import { mediaDevices, RTCPeerConnection } from 'react-native-webrtc'
import type { VoiceRtc } from './voice'

// React Native's WebSocket takes headers as a third argument; the DOM type does not know it.
type RNWebSocketCtor = new (url: string, protocols: string[], options: { headers: Record<string, string> }) => WebSocket
const RNWebSocket = WebSocket as unknown as RNWebSocketCtor

export const platformName = 'native'

export async function post(url: string, headers: Record<string, string>, body?: string) {
  const res = await fetch(url, { method: 'POST', headers, body })
  return { status: res.status, body: await res.text() }
}

export function openSocket(url: string, protocols: string[], headers: Record<string, string>): WebSocket {
  return new RNWebSocket(url, protocols, { headers })
}

export const secretGet = (key: string) => SecureStore.getItemAsync(key)
export const secretSet = (key: string, value: string) => SecureStore.setItemAsync(key, value)
export const prepareSocket = async (_wsUrl: string, _headers: Record<string, string>) => {}
// Mirrored to logcat / the device console so a script on the Mac can follow a run.
export const report = (line: string) => {
  console.log(`[xolo] ${line}`)
  // iOS only: logcat already carries console.log on Android.
  if (Platform.OS === 'ios') LoopbackReceiver.appendLog?.(`${new Date().toISOString()} ${line}`)
}
// Item 2: PKCE with a loopback redirect. On Android the app is a cached process while the Custom Tab
// is in front and gets frozen; the native module holds a short foreground service while it waits.
export const signIn = (baseUrl: string, provider: string): Promise<string> =>
  signInWithLoopback(baseUrl, provider, {
    receiver: LoopbackReceiver,
    randomBytes: n => Crypto.getRandomValues(new Uint8Array(n)),
    sha256: async data => new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data)),
    openBrowser: url => void WebBrowser.openBrowserAsync(url).catch(() => {}),
    // dismissBrowser returns undefined on Android despite its type, hence the Promise.resolve wrapper.
    closeBrowser: () => void Promise.resolve().then(() => WebBrowser.dismissBrowser()).catch(() => {}),
    postJson: async (url, body) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return { status: res.status, body: await res.text() }
    },
    log: line => console.log(`[sign-in] ${line}`)
  })
export const autorun = () => false
export const richAutorun = () => false

// Item 6: react-native-webrtc. It plays the remote track itself; on Android the call starts on the
// earpiece, so playRemote moves it to the loudspeaker (the echo test needs it there).
export const voiceRtc: VoiceRtc = {
  createPeer: () => new RTCPeerConnection() as unknown as globalThis.RTCPeerConnection,
  getMicrophone: async constraints => {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) throw new Error(`microphone permission ${granted}`)
    }
    return (await mediaDevices.getUserMedia(constraints as never)) as unknown as MediaStream
  },
  playRemote: () => {
    // WebRTC sets the communication audio mode as the call starts; switch after it has.
    setTimeout(() => report(`VOICE audio route: ${LoopbackReceiver.setSpeakerphone(true)}`), 500)
  }
}
