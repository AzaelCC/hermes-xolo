// Design 0001 §7.3: Chromium's WebSocket cannot set headers. Main adds the host's custom headers to
// the upgrade, so on desktop socketPrep returns none and the renderer dials with URL and protocols.
import type { SocketOpener } from '@xolo/hermes-client/gateway'

export const desktopSocketOpener: SocketOpener = (url, protocols) => new WebSocket(url, protocols)
