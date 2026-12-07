// Native (iOS, Android) side of the spike's platform interface.
import * as SecureStore from 'expo-secure-store'

// React Native's WebSocket takes headers as a third argument; the DOM type does not know it.
type RNWebSocketCtor = new (url: string, protocols: string[], options: { headers: Record<string, string> }) => WebSocket
const RNWebSocket = WebSocket as unknown as RNWebSocketCtor

export const platformName = 'native'

export async function post(url: string, headers: Record<string, string>) {
  const res = await fetch(url, { method: 'POST', headers })
  return { status: res.status, body: await res.text() }
}

export function openSocket(url: string, protocols: string[], headers: Record<string, string>): WebSocket {
  return new RNWebSocket(url, protocols, { headers })
}

export const secretGet = (key: string) => SecureStore.getItemAsync(key)
export const secretSet = (key: string, value: string) => SecureStore.setItemAsync(key, value)
export const prepareSocket = async (_wsUrl: string, _headers: Record<string, string>) => {}
export const report = (_line: string) => {}
export const signIn = async (_baseUrl: string, _provider: string): Promise<string> => {
  throw new Error('browser sign-in is not built on mobile yet (needs a loopback listener module)')
}
export const autorun = () => false
