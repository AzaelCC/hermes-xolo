import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HttpRequest } from './adapters'
import type { HostConfig } from './config'
import { HermesError, type HermesErrorDetail } from './errors'
import { CONNECT_TIMEOUT_MS, RESPONSE_TIMEOUT_MS, hostUrl, refusalCode, sendRequest } from './request'
import { Secret } from './secret'
import { FakeTransport, jsonResponse } from './testing'
import { TEST_TOKEN } from './test-token'

function config(overrides: Partial<HostConfig> = {}): HostConfig {
  return { id: 'host-1', baseUrl: 'https://hermes.example', customHeaders: [], allowCleartext: false, ...overrides }
}

/** The detail of what `promise` rejects with, which must be a HermesError. */
async function failure(promise: Promise<unknown>): Promise<HermesErrorDetail> {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(HermesError)
  return (error as HermesError).detail
}

describe('the path rule (§3.3)', () => {
  // §9: absolute URLs, //host, backslashes, `..`, encoded separators, prefix escapes.
  const REJECTED = [
    '',
    'api/status',
    'https://evil.example/x',
    'http:/evil.example',
    '//evil.example/x',
    '///evil.example',
    '/api//x',
    '/\\evil.example',
    '\\\\evil.example',
    '/api\\..\\x',
    '/api/x?\\',
    '/..',
    '/../x',
    '/api/../../x',
    '/api/..',
    '/.',
    '/./api',
    '/api/./x',
    '/api/.',
    '/api/%2e%2e/x',
    '/api/%2E%2E/x',
    '/api/.%2e/x',
    '/api/%2e/x',
    '/api%2fx',
    '/api%2F..%2Fx',
    '/api/%5c..%5cx',
    '/api/%5Cx',
    '/\t/evil.example',
    '/.\t./x',
    '/api\n',
    '/api\r\n/x',
    ' /api',
    '/api /x',
    '/api\u0000',
    '/api#fragment',
    '/api?x=1#y'
  ]

  it.each(REJECTED)('rejects %j before the transport sees a request', async path => {
    const transport = new FakeTransport(jsonResponse(200, {}))
    const detail = await failure(
      sendRequest(transport, config({ customHeaders: [{ name: 'X-Token', value: new Secret(TEST_TOKEN) }] }), {
        method: 'GET',
        path,
        bearer: new Secret(TEST_TOKEN)
      })
    )
    expect(detail).toEqual({ kind: 'invalidPath' })
    expect(transport.requests).toEqual([])
  })

  it.each([
    ['/api/status', 'https://hermes.example/api/status'],
    ['/', 'https://hermes.example/'],
    ['/api/sessions?limit=20&q=a//b:c', 'https://hermes.example/api/sessions?limit=20&q=a//b:c'],
    ['/api/sessions/abc:def', 'https://hermes.example/api/sessions/abc:def'],
    ['/api/files/report.v2.txt', 'https://hermes.example/api/files/report.v2.txt'],
    ['/api/..x/.well-known/x..', 'https://hermes.example/api/..x/.well-known/x..'],
    ['/api/a%20b', 'https://hermes.example/api/a%20b']
  ])('accepts %j', (path, url) => {
    expect(hostUrl(config(), path)).toBe(url)
  })
})

describe('the base URL and its prefix', () => {
  it.each([
    ['https://hermes.example', 'https://hermes.example/api/status'],
    ['https://hermes.example/', 'https://hermes.example/api/status'],
    ['https://hermes.example:8443/hermes', 'https://hermes.example:8443/hermes/api/status'],
    ['https://hermes.example/hermes/', 'https://hermes.example/hermes/api/status'],
    ['https://hermes.example/a/b//', 'https://hermes.example/a/b/api/status'],
    ['https://HERMES.example:443/Hermes', 'https://hermes.example/Hermes/api/status'],
    ['http://192.168.1.20:8642/hermes', 'http://192.168.1.20:8642/hermes/api/status']
  ])('%s keeps its prefix', (baseUrl, url) => {
    expect(hostUrl(config({ baseUrl, allowCleartext: true }), '/api/status')).toBe(url)
  })

  it('keeps the prefix on every path', async () => {
    const transport = new FakeTransport(jsonResponse(200, {}), jsonResponse(200, {}), jsonResponse(200, {}))
    const host = config({ baseUrl: 'https://hermes.example/team/hermes' })
    for (const path of ['/api/status', '/api/auth/providers', '/auth/native/token']) {
      await sendRequest(transport, host, { method: 'GET', path })
    }
    expect(transport.requests.map(req => req.url)).toEqual([
      'https://hermes.example/team/hermes/api/status',
      'https://hermes.example/team/hermes/api/auth/providers',
      'https://hermes.example/team/hermes/auth/native/token'
    ])
  })

  it.each([
    ['not a url'],
    ['https://user:pass@hermes.example'],
    ['https://hermes.example/?x=1'],
    ['https://hermes.example/#x'],
    ['https://hermes.example/a%2fb'],
    ['https://hermes.example/a%2e%2e/b']
  ])('refuses the base URL %s as invalidPath', async baseUrl => {
    const transport = new FakeTransport(jsonResponse(200, {}))
    expect(await failure(sendRequest(transport, config({ baseUrl }), { method: 'GET', path: '/api/status' }))).toEqual({
      kind: 'invalidPath'
    })
    expect(transport.requests).toEqual([])
  })

  it.each([
    ['http://hermes.example', true],
    ['http://192.168.1.20:8642', false],
    ['ws://192.168.1.20:8642', true],
    ['wss://hermes.example', false],
    ['ftp://192.168.1.20', true]
  ])('refuses %s (opt-in %s) as cleartextRefused before sending', async (baseUrl, allowCleartext) => {
    const transport = new FakeTransport(jsonResponse(200, {}))
    const detail = await failure(
      sendRequest(transport, config({ baseUrl, allowCleartext }), { method: 'GET', path: '/api/status' })
    )
    expect(detail).toEqual({ kind: 'cleartextRefused' })
    expect(transport.requests).toEqual([])
  })
})

describe('headers', () => {
  async function sentHeaders(host: HostConfig, bearer?: Secret, body?: unknown): Promise<Record<string, string>> {
    const transport = new FakeTransport(jsonResponse(200, {}))
    await sendRequest(transport, host, {
      method: body === undefined ? 'GET' : 'POST',
      path: '/api/x',
      ...(bearer && { bearer }),
      ...(body !== undefined && { body })
    })
    return (transport.requests[0] as HttpRequest).headers
  }

  it('drops the managed headers in any case and keeps the others', async () => {
    const managed = [
      'Authorization',
      'authorization',
      'COOKIE',
      'Host',
      'oRiGiN',
      'X-Hermes-Session-Token',
      'x-hermes-gateway-ticket',
      'X-HERMES-WINDOW-TICKET'
    ]
    const customHeaders = [
      ...managed.map(name => ({ name, value: new Secret('dropped') })),
      { name: 'CF-Access-Client-Id', value: new Secret('client-id') },
      { name: 'CF-Access-Client-Secret', value: new Secret(TEST_TOKEN) }
    ]
    expect(await sentHeaders(config({ customHeaders }))).toEqual({
      'CF-Access-Client-Id': 'client-id',
      'CF-Access-Client-Secret': TEST_TOKEN,
      Accept: 'application/json'
    })
  })

  it('sets the bearer itself, over a custom Authorization header', async () => {
    const customHeaders = [{ name: 'Authorization', value: new Secret('Basic custom') }]
    const headers = await sentHeaders(config({ customHeaders }), new Secret(TEST_TOKEN))
    expect(headers).toEqual({ Accept: 'application/json', Authorization: `Bearer ${TEST_TOKEN}` })
  })

  it('sends a JSON body with its content type, over a custom one', async () => {
    const transport = new FakeTransport(jsonResponse(200, { ok: true }))
    const customHeaders = [{ name: 'content-type', value: new Secret('text/plain') }]
    await sendRequest(transport, config({ customHeaders }), { method: 'POST', path: '/api/x', body: { a: 1 } })
    expect(transport.requests[0]).toMatchObject({
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: '{"a":1}'
    })
  })

  it('sends no body and no content type without one', async () => {
    const transport = new FakeTransport(jsonResponse(200, {}))
    await sendRequest(transport, config(), { method: 'GET', path: '/api/x' })
    expect(transport.requests[0]).not.toHaveProperty('body')
    expect(transport.requests[0]?.headers).toEqual({ Accept: 'application/json' })
  })
})

describe('HTTP outcomes (§3.5)', () => {
  it.each([
    ['an identifier', { detail: 'session_busy' }, 'session_busy'],
    ['prose', { detail: 'Title too long' }, undefined],
    ['an object detail', { detail: { code: 'busy' } }, undefined],
    ['no detail', { error: 'other' }, undefined],
    ['a non-object body', 'session_busy', undefined]
  ])('reads a refusal code from %s', (_name, body, code) => {
    expect(refusalCode(body)).toBe(code)
  })

  it('returns a 2xx body parsed as JSON', async () => {
    const transport = new FakeTransport(jsonResponse(200, { a: [1] }), jsonResponse(204, ''), jsonResponse(200, ' \n'))
    expect(await sendRequest(transport, config(), { method: 'GET', path: '/api/x' })).toEqual({ a: [1] })
    expect(await sendRequest(transport, config(), { method: 'DELETE', path: '/api/x' })).toBeNull()
    expect(await sendRequest(transport, config(), { method: 'GET', path: '/api/x' })).toBeNull()
  })

  it.each<[string, ReturnType<typeof jsonResponse>, HermesErrorDetail]>([
    ['200 that is not JSON', jsonResponse(200, '<html>'), { kind: 'malformed', detail: 'the body is not JSON' }],
    ['401', jsonResponse(401, { detail: 'Unauthorized' }), { kind: 'unauthorized' }],
    ['401 not JSON', jsonResponse(401, 'nope'), { kind: 'unauthorized' }],
    ['401 other error', jsonResponse(401, { error: 'invalid_token' }), { kind: 'unauthorized' }],
    ['401 session_expired', jsonResponse(401, { error: 'session_expired' }), { kind: 'sessionExpired' }],
    ['429', jsonResponse(429, {}), { kind: 'rateLimited' }],
    ['429 Retry-After seconds', jsonResponse(429, {}, { 'Retry-After': '7' }), { kind: 'rateLimited', retryAfterMs: 7000 }],
    ['429 retry-after lower case', jsonResponse(429, {}, { 'retry-after': ' 0 ' }), { kind: 'rateLimited', retryAfterMs: 0 }],
    ['429 Retry-After unreadable', jsonResponse(429, {}, { 'Retry-After': 'soon' }), { kind: 'rateLimited' }],
    ['500', jsonResponse(500, {}), { kind: 'server', status: 500 }],
    ['502', jsonResponse(502, 'Bad Gateway'), { kind: 'server', status: 502 }],
    ['503', jsonResponse(503, { detail: 'no auth providers registered' }), { kind: 'server', status: 503 }],
    ['503 refusal code', jsonResponse(503, { detail: 'storage_unavailable' }), { kind: 'server', status: 503, code: 'storage_unavailable' }],
    ['503 object detail', jsonResponse(503, { detail: { code: 'busy' } }), { kind: 'server', status: 503 }],
    ['599', jsonResponse(599, {}), { kind: 'server', status: 599 }],
    ['400', jsonResponse(400, {}), { kind: 'unexpected', status: 400 }],
    ['400 refusal code', jsonResponse(400, { detail: 'invalid_params' }), { kind: 'unexpected', status: 400, code: 'invalid_params' }],
    ['400 prose detail', jsonResponse(400, { detail: 'Title too long' }), { kind: 'unexpected', status: 400 }],
    ['403', jsonResponse(403, {}), { kind: 'unexpected', status: 403 }],
    ['404', jsonResponse(404, {}), { kind: 'unexpected', status: 404 }],
    ['409 refusal code', jsonResponse(409, { detail: 'revision_conflict' }), { kind: 'unexpected', status: 409, code: 'revision_conflict' }],
    ['409 with non-JSON body', jsonResponse(409, 'conflict'), { kind: 'unexpected', status: 409 }],
    ['418', jsonResponse(418, {}), { kind: 'unexpected', status: 418 }],
    ['302 (redirects are not followed)', jsonResponse(302, '', { Location: 'https://evil.example/' }), { kind: 'unexpected', status: 302 }],
    ['304', jsonResponse(304, ''), { kind: 'unexpected', status: 304 }],
    ['600', jsonResponse(600, {}), { kind: 'unexpected', status: 600 }]
  ])('maps %s', async (_name, response, detail) => {
    const transport = new FakeTransport(response)
    expect(await failure(sendRequest(transport, config(), { method: 'GET', path: '/api/x' }))).toEqual(detail)
  })

  it('reads a Retry-After date against the clock', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-07T12:00:00Z') })
    try {
      const transport = new FakeTransport(jsonResponse(429, {}, { 'Retry-After': 'Mon, 07 Dec 2026 12:00:30 GMT' }))
      expect(await failure(sendRequest(transport, config(), { method: 'GET', path: '/api/x' }))).toEqual({
        kind: 'rateLimited',
        retryAfterMs: 30_000
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it.each<[string, Error, HermesErrorDetail]>([
    ['a DNS failure', new TypeError('getaddrinfo ENOTFOUND hermes.example'), { kind: 'unreachable', cause: 'getaddrinfo ENOTFOUND hermes.example' }],
    ['a refused connection', new Error('connect ECONNREFUSED 192.168.1.20:8642'), { kind: 'unreachable', cause: 'connect ECONNREFUSED 192.168.1.20:8642' }],
    ['an error with no message', new TypeError(''), { kind: 'unreachable', cause: 'TypeError' }],
    ['a certificate failure', new Error('unable to verify the first certificate'), { kind: 'tls', cause: 'unable to verify the first certificate' }],
    ['an SSL failure', new Error('SSL handshake failed'), { kind: 'tls', cause: 'SSL handshake failed' }],
    ['a transport-classified TLS failure', new HermesError({ kind: 'tls', cause: 'untrusted root' }), { kind: 'tls', cause: 'untrusted root' }],
    ['a transport HermesError of another kind', new HermesError({ kind: 'timeout' }), { kind: 'unreachable', cause: 'The host did not answer in time' }]
  ])('maps %s', async (_name, thrown, detail) => {
    const transport = new FakeTransport(thrown)
    expect(await failure(sendRequest(transport, config(), { method: 'GET', path: '/api/x' }))).toEqual(detail)
  })

  it('maps a transport that throws synchronously', async () => {
    const transport = {
      send: () => {
        throw new Error('offline')
      }
    }
    expect(await failure(sendRequest(transport, config(), { method: 'GET', path: '/api/x' }))).toEqual({
      kind: 'unreachable',
      cause: 'offline'
    })
  })
})

describe('timeouts', () => {
  const DEADLINE_MS = CONNECT_TIMEOUT_MS + RESPONSE_TIMEOUT_MS

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('are 15 s to connect plus 30 s for the response', () => {
    expect(DEADLINE_MS).toBe(45_000)
  })

  it('aborts the signal and fails as unreachable at the deadline, even if the transport ignores it', async () => {
    let signal: AbortSignal | undefined
    const transport = new FakeTransport(req => {
      signal = req.signal
      return new Promise(() => {}) // never answers
    })
    const result = failure(sendRequest(transport, config(), { method: 'GET', path: '/api/x' }))
    await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal?.aborted).toBe(true)
    expect(await result).toEqual({ kind: 'unreachable', cause: 'timed out' })
  })

  it('fails as unreachable when the transport rejects on abort', async () => {
    const transport = new FakeTransport(
      req =>
        new Promise((_resolve, reject) => {
          req.signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')))
        })
    )
    const result = failure(sendRequest(transport, config(), { method: 'GET', path: '/api/x' }))
    await vi.advanceTimersByTimeAsync(DEADLINE_MS)
    expect(await result).toEqual({ kind: 'unreachable', cause: 'timed out' })
  })

  it('lets an answer just before the deadline through, and leaves no timer behind', async () => {
    const transport = new FakeTransport(
      () => new Promise(resolve => setTimeout(() => resolve(jsonResponse(200, { ok: true })), DEADLINE_MS - 1))
    )
    const result = sendRequest(transport, config(), { method: 'GET', path: '/api/x' })
    await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1)
    expect(await result).toEqual({ ok: true })
    expect(vi.getTimerCount()).toBe(0)
  })
})
