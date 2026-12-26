// Design 0001 §3.3 and §3.5: building every request to a host, sending it through the transport,
// and turning what comes back into a body or a HermesError.

import type { HttpResponse, HttpTransport } from './adapters'
import { isTransportAllowed } from './cleartext'
import type { HostConfig } from './config'
import { HermesError } from './errors'
import type { Secret } from './secret'

/** §3.3: 15 s to connect plus 30 s for the response. */
export const CONNECT_TIMEOUT_MS = 15_000
export const RESPONSE_TIMEOUT_MS = 30_000

/** Headers Hermes Agent manages itself; a host's custom headers never set them (§3.3). */
export const MANAGED_HEADERS: readonly string[] = [
  'authorization',
  'cookie',
  'host',
  'origin',
  'x-hermes-session-token',
  'x-hermes-gateway-ticket',
  'x-hermes-window-ticket'
]

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface HostRequest {
  method: HttpMethod
  /** A path on the host, after its prefix; the path rule of §3.3 applies. May carry a query. */
  path: string
  /** Sent as JSON. */
  body?: unknown
  /** Present when the call is authenticated (§4.5). */
  bearer?: Secret
  signal?: AbortSignal
  /** Other secrets carried in the body, for transport-error redaction. */
  secrets?: readonly Secret[]
}

const invalidPath = () => new HermesError({ kind: 'invalidPath' })

/**
 * Checks `path` against §3.3: a single leading `/` (so no scheme), no `//`, no backslash, no `.`
 * or `..` segment, no percent-encoded `/`, `\` or `.`, and no whitespace, control character or
 * fragment anywhere. The query, after the first `?`, is held only to the last of those. Throws
 * `invalidPath`.
 */
export function checkPath(path: string): void {
  const queryAt = path.indexOf('?')
  const pathPart = queryAt === -1 ? path : path.slice(0, queryAt)
  // Whitespace and control characters anywhere: a URL parser drops tabs and newlines, so `/.\t./`
  // would reach it as `/../`.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  if (/[\s\u0000-\u001f\u007f\\#]/.test(path)) throw invalidPath()
  if (!pathPart.startsWith('/') || pathPart.includes('//')) throw invalidPath()
  if (/%(2f|5c|2e)/i.test(pathPart)) throw invalidPath()
  const segments = pathPart.split('/')
  if (segments.some(segment => segment === '.' || segment === '..')) throw invalidPath()
}

/**
 * The URL for `path` on the host: the base URL's origin and prefix followed by the path. Refuses a
 * URL the cleartext gate refuses (`cleartextRefused`) and anything that would leave the host or
 * its prefix (`invalidPath`), before any request is built.
 */
export function hostUrl(config: Pick<HostConfig, 'baseUrl' | 'allowCleartext'>, path: string): string {
  const base = parseBase(config.baseUrl)
  if (!isTransportAllowed(base.href, config.allowCleartext) || !/^https?:$/.test(base.protocol)) {
    throw new HermesError({ kind: 'cleartextRefused' })
  }
  checkPath(path)
  const prefix = base.pathname.replace(/\/+$/, '')
  const url = `${base.origin}${prefix}${path}`
  // Belt and braces: the parsed result must keep the base's origin and prefix.
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw invalidPath()
  }
  if (parsed.origin !== base.origin || !parsed.pathname.startsWith(`${prefix}/`)) throw invalidPath()
  return url
}

/**
 * A base URL that can carry a path: it parses, and has no user info, query or fragment. Its own
 * path is the prefix, held to the path rule. A base URL that cannot be one is `invalidPath`: no
 * path can be checked to stay on it (§3.3).
 */
function parseBase(baseUrl: string): URL {
  let base: URL
  try {
    base = new URL(baseUrl)
  } catch {
    throw invalidPath()
  }
  if (base.username !== '' || base.password !== '' || base.search !== '' || base.hash !== '') {
    throw invalidPath()
  }
  if (base.pathname !== '/') checkPath(base.pathname.replace(/\/+$/, ''))
  return base
}

/**
 * The headers for a request: the host's custom headers without the managed ones (compared
 * case-insensitively), then the client's own.
 */
export function requestHeaders(
  config: Pick<HostConfig, 'customHeaders'>,
  options: { bearer?: Secret; json: boolean }
): Record<string, string> {
  const headers = customHeaderEntries(config)
  const put = (name: string, value: string) => headers.set(name.toLowerCase(), [name, value])
  put('Accept', 'application/json')
  if (options.json) put('Content-Type', 'application/json')
  if (options.bearer) put('Authorization', `Bearer ${options.bearer.reveal()}`)
  return Object.fromEntries(headers.values())
}

/** Shared by HTTP and socket upgrades; never includes Hermes Agent's managed headers. */
export function customHeaders(config: Pick<HostConfig, 'customHeaders'>): Record<string, string> {
  return Object.fromEntries(customHeaderEntries(config).values())
}

function customHeaderEntries(config: Pick<HostConfig, 'customHeaders'>): Map<string, [string, string]> {
  const headers = new Map<string, [string, string]>()
  for (const header of config.customHeaders) {
    if (!MANAGED_HEADERS.includes(header.name.toLowerCase())) {
      headers.set(header.name.toLowerCase(), [header.name, header.value.reveal()])
    }
  }
  return headers
}

/**
 * Sends one request to the host and returns its 2xx body parsed as JSON. Every failure is a
 * `HermesError`, whose message never holds a secret the request carried.
 */
export async function sendRequest(
  transport: HttpTransport,
  config: Pick<HostConfig, 'baseUrl' | 'allowCleartext' | 'customHeaders'>,
  request: HostRequest
): Promise<unknown> {
  const url = hostUrl(config, request.path)
  const json = request.body !== undefined
  const headers = requestHeaders(config, { json, ...(request.bearer && { bearer: request.bearer }) })
  const secrets = [
    ...config.customHeaders.map(header => header.value.reveal()),
    ...(request.bearer ? [request.bearer.reveal()] : []),
    ...(request.secrets ?? []).map(secret => secret.reveal())
  ]
  const response = await withDeadline(CONNECT_TIMEOUT_MS + RESPONSE_TIMEOUT_MS, signal =>
    transport.send({
      method: request.method,
      url,
      headers,
      ...(json && { body: JSON.stringify(request.body) }),
      signal
    }), request.signal
  ).catch((error: unknown) => {
    throw transportFailure(error, secrets)
  })
  return readResponse(response)
}

const TIMED_OUT = Symbol('timed out')

/**
 * Runs `send` with a signal that aborts after `ms`, and rejects then even if `send` ignores the
 * signal: no call hangs. The transport sees one deadline, as it cannot report when it connected.
 */
function withDeadline<T>(ms: number, send: (signal: AbortSignal) => Promise<T>, external?: AbortSignal): Promise<T> {
  const controller = new AbortController()
  const ABORTED = Symbol('aborted')
  let abort = () => {}
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => { controller.abort(); reject(ABORTED) }
    external?.addEventListener('abort', abort, { once: true })
  })
  if (external?.aborted) abort()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(TIMED_OUT)
    }, ms)
  })
  // Through a promise, so a transport that throws synchronously is mapped like any other failure.
  const sent = new Promise<T>((resolve, reject) => {
    if (controller.signal.aborted) reject(ABORTED)
    else resolve(send(controller.signal))
  })
  return Promise.race([sent, deadline, cancelled]).finally(() => {
    clearTimeout(timer)
    external?.removeEventListener('abort', abort)
  })
}

const TLS_PATTERN = /\b(tls|ssl|certificate|cert|handshake)\b/i

/** A rejected send as a HermesError, with every secret of the request scrubbed from its cause. */
function transportFailure(error: unknown, secrets: string[]): HermesError {
  if (error === TIMED_OUT) return new HermesError({ kind: 'unreachable', cause: 'timed out' })
  if (error instanceof HermesError && (error.detail.kind === 'unreachable' || error.detail.kind === 'tls')) {
    return new HermesError({ ...error.detail, cause: redact(error.detail.cause, secrets) })
  }
  const cause = redact(error instanceof Error ? error.message || error.name : String(error), secrets)
  return new HermesError({ kind: TLS_PATTERN.test(cause) ? 'tls' : 'unreachable', cause })
}

function redact(text: string, secrets: string[]): string {
  return secrets.filter(secret => secret !== '').reduce((out, secret) => out.split(secret).join('***'), text)
}

/**
 * §3.5: the body of a 2xx answer parsed as JSON (`null` when empty, as for a 204), or the
 * HermesError for any other outcome.
 */
function readResponse(response: HttpResponse): unknown {
  const { status } = response
  if (status >= 200 && status < 300) {
    if (response.body.trim() === '') return null
    try {
      return JSON.parse(response.body)
    } catch {
      throw new HermesError({ kind: 'malformed', detail: 'the body is not JSON' })
    }
  }
  if (status === 401) {
    throw new HermesError({ kind: isSessionExpired(response.body) ? 'sessionExpired' : 'unauthorized' })
  }
  if (status === 429) {
    const retryAfterMs = parseRetryAfter(headerValue(response, 'retry-after'))
    throw new HermesError({ kind: 'rateLimited', ...(retryAfterMs !== undefined && { retryAfterMs }) })
  }
  const code = refusalCodeFromText(response.body)
  const withCode = code === undefined ? {} : { code }
  if (status >= 500 && status < 600) throw new HermesError({ kind: 'server', status, ...withCode })
  throw new HermesError({ kind: 'unexpected', status, ...withCode })
}

/**
 * A host refusal code from a parsed error body's string `detail` (such as `session_busy`). Only
 * identifier-shaped codes cross: a prose detail can echo the request's content or credentials,
 * and neither belongs in an error (§8).
 */
export function refusalCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('detail' in body)) return undefined
  const detail = body.detail
  return typeof detail === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(detail) ? detail : undefined
}

/** `refusalCode` from a raw error body; an empty or non-JSON body has no code. */
function refusalCodeFromText(body: string): string | undefined {
  if (body.trim() === '') return undefined
  try {
    return refusalCode(JSON.parse(body))
  } catch {
    return undefined
  }
}

/** Hermes Agent answers `{"error":"session_expired"}` when a sign-in can no longer be renewed. */
function isSessionExpired(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body)
    return typeof parsed === 'object' && parsed !== null && 'error' in parsed && parsed.error === 'session_expired'
  } catch {
    return false
  }
}

function headerValue(response: HttpResponse, name: string): string | undefined {
  const entry = Object.entries(response.headers).find(([key]) => key.toLowerCase() === name)
  return entry?.[1]
}

/** `Retry-After` as delay-seconds or an HTTP date, in milliseconds from now. */
function parseRetryAfter(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const text = value.trim()
  if (/^\d+$/.test(text)) return Number(text) * 1000
  const at = Date.parse(text)
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now())
}
