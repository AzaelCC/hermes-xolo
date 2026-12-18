// Design 0001 §7.3: the renderer's WebSocket cannot set headers, so main adds a host's custom
// headers to the gateway upgrade. HostSession.socketPrep registers them just before each dial.
//
// What onBeforeSendHeaders can tell apart is the upgrade's URL and the window that opened it. It
// does not see Sec-WebSocket-Protocol, so not the ticket. The URL's query (profile, and a pasted
// token's `token=`) is there, but registrations carry only the prefix (the contract of archive issue #40), so the
// query cannot be matched either. Hosts that share a base URL thus share the socket endpoint,
// whatever their profile or credentials. A registration is therefore one-shot (the
// next matching upgrade takes it), and a registration whose headers differ from one still waiting
// on the same endpoint waits until that one is taken or expires. Each dial thus gets the headers of
// the host that prepared it.

import { APP_ORIGIN } from './app-protocol'

/** How long a registration waits for its upgrade. The dial follows socketPrep within milliseconds. */
export const SOCKET_HEADERS_TTL_MS = 10_000

interface Registration {
  headers: Record<string, string>
  /** The headers in a canonical form, to tell whether two registrations may share an endpoint. */
  signature: string
  /** Settles when the registration is taken or expires. */
  settled: Promise<void>
  settle(): void
  timer: ReturnType<typeof setTimeout>
}

/**
 * `ws[s]://host[:port]/path` of a socket URL, without query or fragment; undefined for anything else.
 * Comparing whole endpoints, rather than prefixes, keeps `/api/ws-other` and `/api/ws/x` out.
 */
export function socketEndpoint(url: string): string | undefined {
  let parsed: URL
  try { parsed = new URL(url) } catch { return undefined }
  if ((parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') || parsed.username !== '' || parsed.password !== '') {
    return undefined
  }
  return `${parsed.protocol}//${parsed.host}${parsed.pathname}`
}

function signatureOf(headers: Record<string, string>): string {
  const pairs = Object.entries(headers).map(([name, value]): [string, string] => [name.toLowerCase(), value])
  return JSON.stringify(pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

export class SocketHeaderRegistry {
  readonly #byEndpoint = new Map<string, Registration[]>()

  /**
   * HostSessionAdapters.registerSocketHeaders. `urlPrefix` is the socket URL without its query.
   * Resolves once the registration is in place, which may wait for another host's dial (see above).
   */
  async register(urlPrefix: string, headers: Record<string, string>): Promise<void> {
    const endpoint = socketEndpoint(urlPrefix)
    if (!endpoint || endpoint !== urlPrefix) throw new Error('Not a socket endpoint')
    const copy = { ...headers }
    const signature = signatureOf(copy)
    // Not first come, first served across header sets: a waiter woken by one settled registration
    // waits again behind a newer one with other headers. Each is taken within milliseconds of its
    // socketPrep, so this matters only for a host redialling back to back with no backoff.
    for (;;) {
      const conflict = this.#byEndpoint.get(endpoint)?.find(waiting => waiting.signature !== signature)
      if (!conflict) break
      await conflict.settled
    }
    let settle = () => {}
    const settled = new Promise<void>(resolve => { settle = resolve })
    const registration: Registration = {
      headers: copy,
      signature,
      settled,
      settle,
      timer: setTimeout(() => this.#remove(endpoint, registration), SOCKET_HEADERS_TTL_MS)
    }
    const queue = this.#byEndpoint.get(endpoint) ?? []
    queue.push(registration)
    this.#byEndpoint.set(endpoint, queue)
  }

  /** The headers for an upgrade to `url`, taking the oldest registration for its endpoint. */
  take(url: string): Record<string, string> | undefined {
    const endpoint = socketEndpoint(url)
    const registration = endpoint ? this.#byEndpoint.get(endpoint)?.[0] : undefined
    if (!endpoint || !registration) return undefined
    this.#remove(endpoint, registration)
    return registration.headers
  }

  #remove(endpoint: string, registration: Registration): void {
    clearTimeout(registration.timer)
    const queue = (this.#byEndpoint.get(endpoint) ?? []).filter(waiting => waiting !== registration)
    if (queue.length === 0) this.#byEndpoint.delete(endpoint)
    else this.#byEndpoint.set(endpoint, queue)
    registration.settle()
  }
}

/** The parts of Electron's OnBeforeSendHeadersListenerDetails the matcher reads. */
export interface UpgradeDetails {
  url: string
  resourceType: string
  webContentsId?: number
  /** The origin that issued the request; `null` for a sandboxed `::preview` frame. */
  initiatorOrigin?: string
  requestHeaders: Record<string, string>
}

/**
 * The request headers to send: unchanged unless this is a WebSocket upgrade from one of the app's
 * windows to an endpoint with a registration, which then supplies the host's custom headers.
 */
export function upgradeHeaders(
  registry: SocketHeaderRegistry,
  details: UpgradeDetails,
  isAppContents: (webContentsId: number) => boolean
): Record<string, string> {
  // Checked before take(): another page's upgrade must not use up the app's registration. A
  // sandboxed `::preview` frame shares the app's webContents but has an opaque origin, which is
  // `null`, so it cannot take the headers meant for the app's own dial (design 0005 §6.7, §12).
  if (details.resourceType !== 'webSocket' || details.webContentsId === undefined ||
      !isAppContents(details.webContentsId) || details.initiatorOrigin !== APP_ORIGIN) {
    return details.requestHeaders
  }
  const extra = registry.take(details.url)
  if (!extra) return details.requestHeaders
  const names = new Set(Object.keys(extra).map(name => name.toLowerCase()))
  const kept = Object.entries(details.requestHeaders).filter(([name]) => !names.has(name.toLowerCase()))
  return { ...Object.fromEntries(kept), ...extra }
}
