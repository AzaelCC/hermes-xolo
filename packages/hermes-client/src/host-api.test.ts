// eslint-disable-next-line no-restricted-imports -- tests check Node's diagnostic output for secrets
import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostApi, HostConfig } from './host'
import { HostSession, MANAGED_HEADERS, Secret } from './host'
import { HermesError } from './errors'
import { TEST_TOKEN } from './test-token'
import { FakeTransport, MemorySecretStore, jsonResponse } from './testing'

const CONFIG: HostConfig = {
  id: 'host-1', baseUrl: 'https://host.example/team/hermes/', allowCleartext: false,
  customHeaders: [{ name: 'CF-Access-Client-Secret', value: new Secret('proxy-secret') }]
}
const REFRESH = 'refresh-token-only-in-trusted-runtime'
const ME = { user_id: 'user-1', provider: 'password', access_token: TEST_TOKEN, refresh_token: REFRESH }
const IDENTITY = { userId: 'user-1', provider: 'password' }
const TICKET = { ticket: 'single-use-ticket', ttl_seconds: 30, access_token: TEST_TOKEN, refresh_token: REFRESH }
const WEBAPP = 'https://host.example/team/hermes/api/webapp/socket-ticket?socket=gateway'
const WS_TICKET = 'https://host.example/team/hermes/api/auth/ws-ticket'

function session(method: 'browser' | 'sessionToken' = 'browser', config: HostConfig = CONFIG) {
  const store = new MemorySecretStore()
  store.values.set(`hermes.auth.${config.id}`, JSON.stringify({
    method, accessToken: TEST_TOKEN, ...(method === 'browser' && { refreshToken: REFRESH }),
    userId: 'user-1', provider: 'password'
  }))
  const transport = new FakeTransport()
  const host = new HostSession(config, { transport, secretStore: store })
  return { host, transport, store }
}

async function failure(promise: Promise<unknown>): Promise<HermesError> {
  const error: unknown = await promise.catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(HermesError)
  return error as HermesError
}

function expectNoCredentials(value: unknown) {
  const printed = JSON.stringify(value) + inspect(value, { depth: 10, showHidden: true })
  for (const secret of [TEST_TOKEN, REFRESH]) expect(printed).not.toContain(secret)
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T12:00:00Z')) })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('HostApi ticket minting', () => {
  it('mints afresh with bearer, prefix and encoded profile, without putting the ticket in the URL', async () => {
    const { host, transport } = session('browser', { ...CONFIG, profile: 'work /?&=é' })
    transport.answer(jsonResponse(200, TICKET), jsonResponse(200, { ticket: 'next-ticket', ttl_seconds: 12 }))
    expect(await host.mintTicket()).toEqual({ kind: 'ticket', ticket: TICKET.ticket, expiresAt: Date.now() + 30_000 })
    vi.advanceTimersByTime(1000)
    expect(await host.mintTicket()).toEqual({ kind: 'ticket', ticket: 'next-ticket', expiresAt: Date.now() + 12_000 })
    expect(transport.requests).toHaveLength(2)
    for (const request of transport.requests) {
      expect(request).toMatchObject({
        method: 'POST', url: `${WEBAPP}&profile=work%20%2F%3F%26%3D%C3%A9`,
        headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'CF-Access-Client-Secret': 'proxy-secret' }
      })
    }
    const prep = await host.socketPrep()
    expect(new URL(prep.url).searchParams.get('profile')).toBe('work /?&=é')
    expect(prep.url).not.toContain(TICKET.ticket)
    expectNoCredentials(prep)
  })

  it('remembers only the endpoint after a 404, even across sign-out, and isolates other hosts', async () => {
    const { host, transport } = session()
    transport.answer(jsonResponse(404, {}), jsonResponse(200, TICKET), jsonResponse(200, TICKET))
    await host.mintTicket()
    await host.mintTicket()
    await host.signOut()
    transport.answer(jsonResponse(200, ME), jsonResponse(200, TICKET))
    await host.signInWithToken(TEST_TOKEN)
    await host.mintTicket()
    expect(transport.requests.map(request => request.url)).toEqual([
      WEBAPP, WS_TICKET, WS_TICKET, 'https://host.example/team/hermes/api/auth/me', WS_TICKET
    ])
    const other = session('browser', { ...CONFIG, id: 'host-2', baseUrl: 'https://other.example' })
    other.transport.answer(jsonResponse(200, TICKET))
    await other.host.mintTicket()
    expect(other.transport.requests[0]?.url).toBe('https://other.example/api/webapp/socket-ticket?socket=gateway')
  })

  it.each([400, 429, 500, 503])('does not change endpoints or use a URL token on webapp HTTP %s', async status => {
    const { host, transport } = session('sessionToken')
    transport.answer(jsonResponse(status, { detail: TEST_TOKEN }), jsonResponse(200, TICKET))
    expectNoCredentials(await failure(host.mintTicket()))
    expect(transport.requests).toHaveLength(1)
    await host.mintTicket()
    expect(transport.requests.map(request => request.url)).toEqual([WEBAPP, WEBAPP])
    expectNoCredentials(await host.socketPrep())
  })

  it.each([401, 403])('tries both endpoints on webapp HTTP %s before using a session-token URL', async status => {
    const { host, transport, store } = session('sessionToken')
    transport.answer(jsonResponse(status, {}), jsonResponse(401, {}))
    expect(await host.mintTicket()).toEqual({ kind: 'urlToken' })
    expect(transport.requests.map(request => request.url)).toEqual([WEBAPP, WS_TICKET])
    expect(await host.authState()).toMatchObject({ kind: 'signedIn' })
    expect(store.values.has('hermes.auth.host-1')).toBe(true)
    expect(new URL((await host.socketPrep()).url).searchParams.get('token')).toBe(TEST_TOKEN)
  })

  it.each([401, 403])('prefers a legacy ticket on webapp HTTP %s and remembers only a 404', async status => {
    const { host, transport } = session('sessionToken')
    transport.answer(jsonResponse(status, {}), jsonResponse(200, TICKET), jsonResponse(200, TICKET))
    expect(await host.mintTicket()).toMatchObject({ kind: 'ticket' })
    expectNoCredentials(await host.socketPrep())
    expect(await host.mintTicket()).toMatchObject({ kind: 'ticket' })
    expect(transport.requests.map(request => request.url)).toEqual([WEBAPP, WS_TICKET, WEBAPP])
  })

  it('propagates a browser webapp 403 without attempting a session-token fallback', async () => {
    const { host, transport } = session()
    transport.answer(jsonResponse(403, {}))
    expect((await failure(host.mintTicket())).detail).toEqual({ kind: 'unexpected', status: 403 })
    expect(transport.requests.map(request => request.url)).toEqual([WEBAPP])
    expectNoCredentials(await host.socketPrep())
  })

  it.each([401, 403, 404])('uses urlToken only after ws-ticket refuses a session token with HTTP %s', async status => {
    const { host, transport, store } = session('sessionToken')
    transport.answer(jsonResponse(404, {}), jsonResponse(status, { error: 'session_expired' }), jsonResponse(status, {}))
    expect(await host.mintTicket()).toEqual({ kind: 'urlToken' })
    const prep = await host.socketPrep()
    expect(prep.url).toBe(`wss://host.example/team/hermes/api/ws?token=${encodeURIComponent(TEST_TOKEN)}`)
    expect(prep.headers).toEqual({ 'CF-Access-Client-Secret': 'proxy-secret' })
    expect(await host.authState()).toMatchObject({ kind: 'signedIn' })
    expect(store.values.has('hermes.auth.host-1')).toBe(true)
    expect(await host.mintTicket()).toEqual({ kind: 'urlToken' })
    expect(transport.requests.map(request => request.url)).toEqual([WEBAPP, WS_TICKET, WS_TICKET])
  })

  it.each([403, 404])('does not fall back to a browser access token on ws-ticket HTTP %s', async status => {
    const { host, transport } = session()
    transport.answer(jsonResponse(404, {}), jsonResponse(status, {}))
    expect((await failure(host.mintTicket())).detail).toEqual({ kind: 'unexpected', status })
    expectNoCredentials(await host.socketPrep())
  })

  it('refreshes browser credentials and retries a ws-ticket 401 once', async () => {
    const { host, transport } = session()
    transport.answer(jsonResponse(404, {}), jsonResponse(401, {}), jsonResponse(200, {
      access_token: 'rotated-access', refresh_token: 'rotated-refresh', token_type: 'Bearer',
      expires_at: 0, user_id: 'user-1', provider: 'password'
    }), jsonResponse(200, TICKET))
    expect(await host.mintTicket()).toMatchObject({ kind: 'ticket' })
    expect(transport.requests.map(request => request.url)).toEqual([
      WEBAPP, WS_TICKET, 'https://host.example/team/hermes/auth/native/refresh', WS_TICKET
    ])
    expect(transport.requests[3]?.headers.Authorization).toBe('Bearer rotated-access')
  })

  it('expires browser credentials after two ticket 401s without exposing a URL token', async () => {
    const { host, transport } = session()
    transport.answer(jsonResponse(404, {}), jsonResponse(401, {}), jsonResponse(200, {
      access_token: 'rotated-access', refresh_token: 'rotated-refresh', token_type: 'Bearer',
      expires_at: 0, user_id: 'user-1', provider: 'password'
    }), jsonResponse(401, {}))
    expect((await failure(host.mintTicket())).detail).toEqual({ kind: 'sessionExpired' })
    expect(await host.authState()).toEqual({ kind: 'expired' })
    expectNoCredentials(await host.socketPrep())
  })

  it.each([
    jsonResponse(429, {}), jsonResponse(500, {}), jsonResponse(503, {}),
    jsonResponse(200, {}), new Error(`connection lost with ${TEST_TOKEN}`)
  ])('propagates ws-ticket operational and malformed failures instead of downgrading', async answer => {
    const { host, transport } = session('sessionToken')
    transport.answer(jsonResponse(404, {}), answer)
    expectNoCredentials(await failure(host.mintTicket()))
    expectNoCredentials(await host.socketPrep())
    expect(await host.authState()).toMatchObject({ kind: 'signedIn' })
  })

  it.each([
    null, [], {}, { ticket: '', ttl_seconds: 30 }, { ticket: 7, ttl_seconds: 30 },
    { ticket: TEST_TOKEN }, { ticket: TEST_TOKEN, ttl_seconds: '30' },
    { ticket: TEST_TOKEN, ttl_seconds: 0 }, { ticket: TEST_TOKEN, ttl_seconds: -1 },
    { ticket: TEST_TOKEN, ttl_seconds: 1e308 }
  ])('rejects a malformed successful ticket body without leaking its contents', async body => {
    const { host, transport } = session('sessionToken')
    transport.answer(jsonResponse(200, body))
    const error = await failure(host.mintTicket())
    expect(error.detail.kind).toBe('malformed')
    expectNoCredentials(error)
    expect(transport.requests).toHaveLength(1)
  })

  it('clears URL-token mode at the next mint and does not retain it after a successful ticket', async () => {
    const { host, transport } = session('sessionToken')
    transport.answer(jsonResponse(404, {}), jsonResponse(401, {}), jsonResponse(200, TICKET))
    await host.mintTicket()
    expect(new URL((await host.socketPrep()).url).searchParams.get('token')).toBe(TEST_TOKEN)
    await host.mintTicket()
    expectNoCredentials(await host.socketPrep())
  })

  it('does not expose an old fallback token after sign-out or account change', async () => {
    const { host, transport } = session('sessionToken')
    transport.answer(jsonResponse(404, {}), jsonResponse(401, {}))
    await host.mintTicket()
    await host.signOut()
    expect((await failure(host.socketPrep())).detail).toEqual({ kind: 'sessionExpired' })
    transport.answer(jsonResponse(200, ME))
    await host.signInWithToken('different-session-token')
    expect((await failure(host.socketPrep())).detail).toEqual({ kind: 'sessionExpired' })
  })

  it('does not activate URL-token mode if sign-out happens during minting', async () => {
    const { host, transport } = session('sessionToken')
    transport.answer(jsonResponse(404, {}), async () => {
      await host.signOut()
      return jsonResponse(401, {})
    })
    expect((await failure(host.mintTicket())).detail).toEqual({ kind: 'sessionExpired' })
    expectNoCredentials(await host.socketPrep())
  })
})

describe('HostApi socket preparation', () => {
  it.each([
    ['https://host.example/prefix', false, 'wss://host.example/prefix/api/ws'],
    ['http://192.168.1.2:8642/team/hermes/', true, 'ws://192.168.1.2:8642/team/hermes/api/ws'],
    ['http://[fd00::1]:8642/prefix', true, 'ws://[fd00::1]:8642/prefix/api/ws'],
    ['http://host.tail.ts.net/prefix', true, 'ws://host.tail.ts.net/prefix/api/ws']
  ])('prepares %s with its prefix and custom headers', async (baseUrl, allowCleartext, expected) => {
    const { host, transport } = session('sessionToken', {
      ...CONFIG, baseUrl, allowCleartext, customHeaders: [
        ...CONFIG.customHeaders, { name: 'x-CUSTOM', value: new Secret('earlier') },
        { name: 'X-Custom', value: new Secret('latest') },
        ...MANAGED_HEADERS.map(name => ({ name: name.toUpperCase(), value: new Secret(TEST_TOKEN) }))
      ]
    })
    expect(await host.socketPrep()).toEqual({
      url: expected, headers: { 'CF-Access-Client-Secret': 'proxy-secret', 'X-Custom': 'latest' }
    })
    expect(transport.requests).toHaveLength(0)
  })

  it.each([
    ['http://host.example', true], ['http://192.168.1.2', false], ['http://host.local', false],
    ['ws://localhost', true], ['wss://host.example', true], ['ftp://localhost', true]
  ])('refuses %s with opt-in %s before revealing headers', async (baseUrl, allowCleartext) => {
    const reveal = vi.fn(() => 'proxy-secret')
    const secret = new Secret('proxy-secret')
    vi.spyOn(secret, 'reveal').mockImplementation(reveal)
    const { host, transport } = session('sessionToken', {
      ...CONFIG, baseUrl, allowCleartext, customHeaders: [{ name: 'X-Custom', value: secret }]
    })
    expect((await failure(host.socketPrep())).detail).toEqual({ kind: 'cleartextRefused' })
    expect(reveal).not.toHaveBeenCalled()
    expect(transport.requests).toHaveLength(0)
  })
})

describe('HostApi requests and results', () => {
  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const)('authenticates %s requests and returns JSON under the prefix', async method => {
    const { host, transport } = session()
    transport.answer(jsonResponse(200, { sessions: [{ id: 's-1' }] }))
    expect(await host.request(method, '/api/sessions?limit=2', { message: 'hello' })).toEqual({ sessions: [{ id: 's-1' }] })
    expect(transport.requests[0]).toMatchObject({
      method, url: 'https://host.example/team/hermes/api/sessions?limit=2',
      body: JSON.stringify({ message: 'hello' }), headers: { Authorization: `Bearer ${TEST_TOKEN}` }
    })
  })

  it.each([
    '', 'api/status', 'https://evil.example/x', 'http:/evil.example', '//evil.example/x',
    '///evil.example', '/api//x', '/\\evil.example', '\\\\evil.example', '/api\\..\\x', '/api/x?\\',
    '/..', '/../x', '/api/../../x', '/api/..', '/.', '/./api', '/api/./x', '/api/.',
    '/api/%2e%2e/x', '/api/%2E%2E/x', '/api/.%2e/x', '/api/%2e/x',
    '/api%2fx', '/api%2F..%2Fx', '/api/%5c..%5cx', '/api/%5Cx',
    '/\t/evil.example', '/.\t./x', '/api\n', '/api\r\n/x', ' /api', '/api /x',
    '/api\u0000', '/api#fragment', '/api?x=1#y'
  ])('rejects the invalid UI path %j before transport or credential loading', async path => {
    const { host, transport, store } = session()
    const get = vi.spyOn(store, 'get')
    expect((await failure(host.request('GET', path))).detail).toEqual({ kind: 'invalidPath' })
    expect(get).not.toHaveBeenCalled()
    expect(transport.requests).toHaveLength(0)
  })

  it('keeps public methods available without a secret store and fails authenticated methods safely', async () => {
    const transport = new FakeTransport(jsonResponse(200, { version: '1' }))
    const api: HostApi = new HostSession(CONFIG, { transport })
    expect(await api.status()).toEqual({ version: '1' })
    expect(await api.authState()).toEqual({ kind: 'signedOut' })
    expectNoCredentials(await api.socketPrep())
    expect((await failure(api.mintTicket())).detail.kind).toBe('signInFailed')
    expect((await failure(api.request('GET', '/api/sessions'))).detail.kind).toBe('signInFailed')
    expect((await failure(api.request('GET', '//evil.example'))).detail.kind).toBe('invalidPath')
  })

  it('keeps tokens and refresh tokens out of the results of every HostApi method', async () => {
    const { host, transport } = session()
    await host.signOut()
    const browserHost = new HostSession(CONFIG, {
      transport: new FakeTransport(jsonResponse(200, {
        access_token: TEST_TOKEN, refresh_token: REFRESH, token_type: 'Bearer', expires_at: 0,
        user_id: 'user-1', provider: 'password'
      }), jsonResponse(200, ME)),
      secretStore: new MemorySecretStore(),
      receiver: { start: async () => 42317, next: async () => '/callback?code=one-use&state=AAAAAAAAAAAAAAAAAAAAAA', stop: () => {} },
      browser: { open: () => {}, close: () => {} },
      random: { bytes: n => new Uint8Array(n), sha256: async () => new Uint8Array(32) }
    })
    transport.answer(jsonResponse(200, ME), jsonResponse(200, { version: '1', ...ME }),
      jsonResponse(200, { providers: [{ name: 'password', ...ME }], ...ME }),
      jsonResponse(200, TICKET), jsonResponse(200, { sessions: ['s-1'], ...ME }))
    const api: HostApi = host
    const results = {
      signInWithToken: await api.signInWithToken(TEST_TOKEN),
      status: await api.status(), providers: await api.providers(), authState: await api.authState(),
      mintTicket: await api.mintTicket(), socketPrep: await api.socketPrep(),
      request: await api.request('GET', '/api/sessions'),
      cancelSignIn: await api.cancelSignIn(),
      signOut: await api.signOut(), signInWithBrowser: await browserHost.signInWithBrowser()
    } satisfies Record<keyof HostApi, unknown>
    expectNoCredentials(results)
    expect(results.signInWithToken).toEqual(IDENTITY)
    expect(results.request).toEqual({ sessions: ['s-1'], user_id: 'user-1', provider: 'password', access_token: '***', refresh_token: '***' })
  })

  it('redacts echoed secrets recursively, including object keys and fresh credential fields', async () => {
    const { host, transport } = session()
    transport.answer(jsonResponse(200, {
      [TEST_TOKEN]: `Bearer ${TEST_TOKEN}`, nested: [{ description: REFRESH, refreshToken: 'new-refresh' }],
      access_token: 'new-access', count: 2, enabled: true, empty: null
    }))
    const response = await host.request('GET', '/api/example')
    expectNoCredentials(response)
    expect(response).toEqual({
      '***': 'Bearer ***', nested: [{ description: '***', refreshToken: '***' }],
      access_token: '***', count: 2, enabled: true, empty: null
    })
  })

  it('redacts old and rotated credentials from a result after a 401 retry', async () => {
    const { host, transport } = session()
    transport.answer(jsonResponse(401, {}), jsonResponse(200, {
      access_token: 'rotated-access', refresh_token: 'rotated-refresh', token_type: 'Bearer', expires_at: 0,
      provider: 'password', user_id: 'user-1'
    }), jsonResponse(200, [TEST_TOKEN, REFRESH, 'rotated-access', 'rotated-refresh']))
    expect(await host.request('GET', '/api/example')).toEqual(['***', '***', '***', '***'])
  })

  it('keeps tokens out of errors and logs while allowing the one documented URL result', async () => {
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')]
    const { host, transport } = session('sessionToken')
    transport.answer(jsonResponse(404, {}), jsonResponse(401, { error: TEST_TOKEN, refresh_token: REFRESH }),
      new Error(`Bearer ${TEST_TOKEN}`))
    expectNoCredentials(await host.mintTicket())
    const prep = await host.socketPrep()
    expect(new URL(prep.url).searchParams.get('token')).toBe(TEST_TOKEN)
    expectNoCredentials(prep.headers)
    expectNoCredentials(await failure(host.request('GET', '/api/sessions')))
    expectNoCredentials(logs.map(log => log.mock.calls))
  })
})
