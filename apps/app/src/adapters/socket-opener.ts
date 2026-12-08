// Design 0001 §3.6 and design 0002 §7.2: React Native's WebSocket takes the host's custom headers
// as a third argument. The desktop renderer uses its own opener (design 0001 §7.3), because
// Chromium's WebSocket cannot set headers.

import type { SocketOpener } from '@xolo/hermes-client/host'

interface WebSocketOptions {
  headers: Record<string, string>
}

/** React Native adds an options argument to the browser constructor's signature. */
type WebSocketWithHeaders = new (
  url: string,
  protocols?: string | string[],
  options?: WebSocketOptions
) => WebSocket

export const openSocket: SocketOpener = (url, protocols, headers) => {
  const Socket = WebSocket as unknown as WebSocketWithHeaders
  return new Socket(url, protocols, { headers })
}
