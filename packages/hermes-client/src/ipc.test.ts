// eslint-disable-next-line no-restricted-imports -- tests scan Node's diagnostic output for secrets
import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HostSession, Secret, type HostApi, type HostConfig } from './host'
import {
  createHostApiProxy, HermesError, serveHostApi,
  type HermesErrorDetail, type HostApiHandler, type HostApiReply
} from './ipc'
import { TEST_TOKEN } from './test-token'
import { FakeTransport, MemorySecretStore, jsonResponse } from './testing'

const REFRESH = 'ipc-refresh-token-only-in-main'
const HEADER = 'ipc-proxy-header-only-in-main'
const IDENTITY = { userId: 'user-1', provider: 'password' }
const CONFIG: HostConfig = {
  id: 'host-1', baseUrl: 'https://host.example/team/hermes/', allowCleartext: false,
  customHeaders: [{ name: 'CF-Access-Client-Secret', value: new Secret(HEADER) }],
  profile: 'work /?&=é'
}

function wire(sessions: ReadonlyMap<string, HostApi>) {
  let handler: HostApiHandler = async () => { throw new Error('No handler registered') }
  const sent: Array<{ hostId: unknown; method: unknown; args: unknown }> = []
  const received: HostApiReply[] = []
  serveHostApi(registered => { handler = registered }, sessions)
  const invoke = async (hostId: unknown, method: unknown, args: unknown) => {
    const cloned = structuredClone({ hostId, method, args })
    sent.push(cloned)
    const reply = await handler(cloned.hostId, cloned.method, cloned.args)
    expect(reply).not.toBeInstanceOf(Error)
    const result = structuredClone(reply)
    expect(result).toEqual(reply)
    received.push(result)
    return result
  }
  return { invoke, sent, received, proxy: createHostApiProxy(invoke, CONFIG.id) }
}

function stub(): HostApi {
  return {
    status: vi.fn(async () => ({ version: '1' })),
    providers: vi.fn(async () => [{ name: 'password', displayName: 'Password', supportsPassword: true }]),
    authState: vi.fn(async () => ({ kind: 'signedIn' as const, identity: IDENTITY })),
    signInWithBrowser: vi.fn(async () => IDENTITY),
    signInWithToken: vi.fn(async () => IDENTITY),
    cancelSignIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    mintTicket: vi.fn(async () => ({ kind: 'ticket' as const, ticket: 'one-use-ticket', expiresAt: 123456 })),
    request: vi.fn(async () => ({ sessions: [{ id: 's-1' }], count: 1, enabled: true, empty: null })),
    socketPrep: vi.fn(async () => ({ url: 'wss://host.example/team/hermes/api/ws', headers: {} }))
  }
}

function desktop(config: HostConfig = CONFIG) {
  const transport = new FakeTransport()
  const store = new MemorySecretStore()
  const registerSocketHeaders = vi.fn<(prefix: string, headers: Record<string, string>) => void | Promise<void>>()
  const host = new HostSession(config, {
    transport, secretStore: store, registerSocketHeaders,
    receiver: {
      start: async () => 42317,
      next: async () => '/callback?code=one-use-code&state=AAAAAAAAAAAAAAAAAAAAAA',
      stop: () => {}
    },
    browser: { open: () => {}, close: () => {} },
    random: { bytes: n => new Uint8Array(n), sha256: async () => new Uint8Array(32) }
  })
  return { host, transport, store, registerSocketHeaders, ...wire(new Map([[config.id, host]])) }
}

function expectNoSecrets(value: unknown) {
  const printed = JSON.stringify(value) + inspect(value, { depth: 10, showHidden: true })
  for (const secret of [TEST_TOKEN, REFRESH, HEADER]) expect(printed).not.toContain(secret)
}

async function failure(promise: Promise<unknown>): Promise<HermesError> {
  const error: unknown = await promise.catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(HermesError)
  if (!(error instanceof HermesError)) throw new Error('Expected a HermesError')
  return error
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T12:00:00Z')) })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('desktop HostApi IPC', () => {
  it('round-trips every method and its arguments through structuredClone', async () => {
    const host = stub()
    const { proxy, sent, received } = wire(new Map([[CONFIG.id, host]]))
    const body = { message: 'hello', nested: [1, false, null, { attachments: [] }] }
    const results = {
      status: await proxy.status(), providers: await proxy.providers(), authState: await proxy.authState(),
      signInWithBrowser: await proxy.signInWithBrowser('password'),
      signInWithToken: await proxy.signInWithToken('token-submitted-by-user'),
      cancelSignIn: await proxy.cancelSignIn(), signOut: await proxy.signOut(), mintTicket: await proxy.mintTicket(),
      request: await proxy.request('POST', '/api/sessions', body), socketPrep: await proxy.socketPrep()
    } satisfies Record<keyof HostApi, unknown>
    for (const fn of Object.values(host)) expect(fn).toHaveBeenCalledOnce()
    expect(results).toEqual({
      status: { version: '1' },
      providers: [{ name: 'password', displayName: 'Password', supportsPassword: true }],
      authState: { kind: 'signedIn', identity: IDENTITY },
      signInWithBrowser: IDENTITY, signInWithToken: IDENTITY, cancelSignIn: undefined, signOut: undefined,
      mintTicket: { kind: 'ticket', ticket: 'one-use-ticket', expiresAt: 123456 },
      request: { sessions: [{ id: 's-1' }], count: 1, enabled: true, empty: null },
      socketPrep: { url: 'wss://host.example/team/hermes/api/ws', headers: {} }
    })
    expect(host.signInWithBrowser).toHaveBeenCalledWith('password')
    expect(host.signInWithToken).toHaveBeenCalledWith('token-submitted-by-user')
    expect(host.request).toHaveBeenCalledWith('POST', '/api/sessions', body)
    expect(vi.mocked(host.request).mock.calls[0]?.[2]).not.toBe(body)
    expectNoSecrets([sent, received])
  })

  it('preserves omitted optional arguments and all supported HTTP verbs', async () => {
    const host = stub()
    const { proxy, sent } = wire(new Map([[CONFIG.id, host]]))
    await proxy.signInWithBrowser()
    expect(host.signInWithBrowser).toHaveBeenCalledWith(undefined)
    for (const verb of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      await proxy.request(verb, '/api/example')
      expect(host.request).toHaveBeenCalledWith(verb, '/api/example', undefined)
    }
    expect(sent).toEqual([
      { hostId: CONFIG.id, method: 'signInWithBrowser', args: [] },
      ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(verb => ({ hostId: CONFIG.id, method: 'request', args: [verb, '/api/example'] }))
    ])
  })

  it('routes by host id and observes sessions added or removed after registration', async () => {
    const first = stub()
    const second = stub()
    vi.mocked(second.status).mockResolvedValue({ version: '2' })
    const sessions = new Map([[CONFIG.id, first]])
    const { invoke, proxy } = wire(sessions)
    sessions.set('host-2', second)
    expect(await proxy.status()).toEqual({ version: '1' })
    expect(await createHostApiProxy(invoke, 'host-2').status()).toEqual({ version: '2' })
    sessions.delete(CONFIG.id)
    expect((await failure(proxy.status())).detail).toEqual({ kind: 'notConnected' })
    expect(first.status).toHaveBeenCalledOnce()
    expect(second.status).toHaveBeenCalledOnce()
  })

  const details: HermesErrorDetail[] = [
    { kind: 'unreachable', cause: 'Offline' }, { kind: 'tls', cause: 'Certificate rejected' },
    { kind: 'cleartextRefused' }, { kind: 'signInFailed' }, { kind: 'unauthorized' },
    { kind: 'sessionExpired' }, { kind: 'rateLimited' }, { kind: 'rateLimited', retryAfterMs: 2500 },
    { kind: 'server', status: 503 }, { kind: 'unexpected', status: 403 },
    { kind: 'unexpected', status: 409, code: 'revision_conflict' },
    { kind: 'server', status: 503, code: 'storage_unavailable' },
    { kind: 'malformed', detail: 'Missing version' }, { kind: 'notConnected' },
    { kind: 'rpc', code: -32000, message: 'Request refused' }, { kind: 'timeout' }, { kind: 'invalidPath' }
  ]
  it.each(details)('rebuilds $kind from a plain HermesErrorDetail', async detail => {
    const host = stub()
    const original = new HermesError(detail)
    vi.mocked(host.status).mockRejectedValue(original)
    const { proxy, received } = wire(new Map([[CONFIG.id, host]]))
    const error = await failure(proxy.status())
    expect(error).not.toBe(original)
    expect(error.detail).toEqual(detail)
    expect(error.message).toBe(original.message)
    expect(error.name).toBe('HermesError')
    expect(received).toEqual([{ ok: false, error: detail }])
  })

  it.each([
    ['constructor', []], ['__proto__', []], ['toString', []], ['onAuthState', []], ['status', ['extra']],
    ['providers', [null]], ['authState', [1]], ['signOut', [true]], ['mintTicket', [{}]], ['socketPrep', [0]],
    ['cancelSignIn', [true]], ['signInWithToken', []], ['signInWithToken', [123]], ['signInWithToken', ['token', 'extra']],
    ['signInWithBrowser', [null]], ['signInWithBrowser', ['password', {}]],
    ['request', ['TRACE', '/api/x']], ['request', ['GET']], ['request', ['GET', 1]],
    ['request', ['GET', '/api/x', null, 'extra']], ['status', {}], [null, []]
  ])('rejects invalid IPC calls to %s before invoking the session', async (method, args) => {
    const host = stub()
    const { invoke } = wire(new Map([[CONFIG.id, host]]))
    expect(await invoke(CONFIG.id, method, args)).toEqual({
      ok: false, error: { kind: 'malformed', detail: 'Invalid HostApi call' }
    })
    for (const fn of Object.values(host)) expect(fn).not.toHaveBeenCalled()
  })

  it('rejects invalid and unknown host ids without echoing input', async () => {
    const { invoke, received } = wire(new Map([[CONFIG.id, stub()]]))
    expect(await invoke({ secret: TEST_TOKEN }, 'status', [])).toMatchObject({ ok: false })
    expect(await invoke(TEST_TOKEN, 'status', [])).toEqual({ ok: false, error: { kind: 'notConnected' } })
    expectNoSecrets(received)
  })

  it('sanitizes unexpected session and IPC transport failures', async () => {
    const host = stub()
    vi.mocked(host.status).mockRejectedValue(new Error(`${TEST_TOKEN} ${REFRESH} ${HEADER}`))
    const { proxy, received } = wire(new Map([[CONFIG.id, host]]))
    expectNoSecrets(await failure(proxy.status()))
    expect(received).toEqual([{ ok: false, error: { kind: 'unreachable', cause: 'Host API call failed' } }])
    const broken = createHostApiProxy(async () => { throw new Error(TEST_TOKEN) }, CONFIG.id)
    const error = await failure(broken.status())
    expect(error.detail).toEqual({ kind: 'unreachable', cause: 'Host API IPC failed' })
    expectNoSecrets(error)
  })

  it('carries a caller’s own failure through the optional hooks', async () => {
    const host = stub()
    vi.mocked(host.status).mockRejectedValue(new Error('not a HermesError'))
    let handler: HostApiHandler<{ custom: 'failure' }> = async () => { throw new Error('No handler registered') }
    serveHostApi<{ custom: 'failure' }>(
      registered => { handler = registered },
      new Map([[CONFIG.id, host]]),
      () => ({ custom: 'failure' })
    )
    class CallerError extends Error {}
    const proxy = createHostApiProxy(
      (hostId, method, args) => handler(hostId, method, args),
      CONFIG.id,
      custom => {
        expect(custom).toEqual({ custom: 'failure' })
        throw new CallerError('mapped by the caller')
      }
    )
    await expect(proxy.status()).rejects.toBeInstanceOf(CallerError)
  })

  const malformedReplies: Array<[string, unknown]> = [
    ['undefined', undefined], ['null', null], ['boolean', false], ['number', 1],
    ['string', TEST_TOKEN], ['array', []], ['empty object', {}],
    ['nonboolean ok', { ok: 'true', value: TEST_TOKEN }],
    ['success without a value', { ok: true, extra: TEST_TOKEN }],
    ['failure without a detail', { ok: false }],
    ['null detail', { ok: false, error: null }],
    ['array detail', { ok: false, error: [] }],
    ['detail without a kind', { ok: false, error: { message: TEST_TOKEN } }],
    ['unknown kind', { ok: false, error: { kind: TEST_TOKEN } }],
    ['missing cause', { ok: false, error: { kind: 'unreachable' } }],
    ['nonstring cause', { ok: false, error: { kind: 'tls', cause: { token: TEST_TOKEN } } }],
    ['invalid retry interval', { ok: false, error: { kind: 'rateLimited', retryAfterMs: TEST_TOKEN } }],
    ['nonfinite retry interval', { ok: false, error: { kind: 'rateLimited', retryAfterMs: Infinity } }],
    ['missing status', { ok: false, error: { kind: 'server' } }],
    ['nonnumber status', { ok: false, error: { kind: 'unexpected', status: TEST_TOKEN } }],
    ['nonfinite status', { ok: false, error: { kind: 'server', status: NaN } }],
    ['nonstring host refusal code', { ok: false, error: { kind: 'unexpected', status: 409, code: { value: TEST_TOKEN } } }],
    ['missing malformed detail', { ok: false, error: { kind: 'malformed' } }],
    ['invalid RPC code', { ok: false, error: { kind: 'rpc', code: TEST_TOKEN, message: 'Failed' } }],
    ['nonfinite RPC code', { ok: false, error: { kind: 'rpc', code: Infinity, message: 'Failed' } }],
    ['missing RPC message', { ok: false, error: { kind: 'rpc', code: -32000 } }]
  ]
  it.each(malformedReplies)('reports a malformed %s reply as a sanitized HermesError', async (_name, reply) => {
    const proxy = createHostApiProxy(async () => structuredClone(reply), CONFIG.id)
    const error = await failure(proxy.status())
    expect(error.detail).toEqual({ kind: 'malformed', detail: 'Invalid HostApi IPC reply' })
    expectNoSecrets(error)
  })

  it.each([undefined, null, false, 0, ''])('preserves a successful falsy result (%s)', async value => {
    const proxy = createHostApiProxy(async () => structuredClone({ ok: true, value }), CONFIG.id)
    expect(await proxy.request('GET', '/api/example')).toBe(value)
  })

  it('ignores extra fields when rebuilding a valid error detail', async () => {
    const proxy = createHostApiProxy(async () => structuredClone({
      ok: false, error: { kind: 'timeout', extra: TEST_TOKEN }, extra: HEADER
    }), CONFIG.id)
    const error = await failure(proxy.status())
    expect(error.detail).toEqual({ kind: 'timeout' })
    expectNoSecrets(error)
  })

  it('refuses to send headers from a session missing desktop registration', async () => {
    const host = new HostSession(CONFIG, { transport: new FakeTransport() })
    const { proxy, received } = wire(new Map([[CONFIG.id, host]]))
    expect((await failure(proxy.socketPrep())).detail.kind).toBe('malformed')
    expectNoSecrets(received)
  })
})

describe('desktop sessions over IPC', () => {
  it('keeps stored tokens and custom headers out of every method result', async () => {
    const { proxy, transport, sent, received, registerSocketHeaders, store } = desktop()
    const me = { user_id: 'user-1', provider: 'password', access_token: TEST_TOKEN, refresh_token: REFRESH }
    transport.answer(
      jsonResponse(200, me),
      jsonResponse(200, {
        access_token: TEST_TOKEN, refresh_token: REFRESH, token_type: 'Bearer', expires_at: 0,
        user_id: 'user-1', provider: 'password'
      }), jsonResponse(200, me), jsonResponse(200, { version: '1', ...me }),
      jsonResponse(200, { providers: [{ name: 'password', supports_password: true }], ...me }),
      jsonResponse(200, { ticket: 'one-use-ticket', ttl_seconds: 30, ...me }),
      jsonResponse(200, { sessions: ['s-1'], echo: [TEST_TOKEN, REFRESH, HEADER], ...me })
    )
    const results = {
      signInWithToken: await proxy.signInWithToken(TEST_TOKEN),
      cancelSignIn: await proxy.cancelSignIn(),
      signOut: await proxy.signOut(), signInWithBrowser: await proxy.signInWithBrowser('password'),
      status: await proxy.status(), providers: await proxy.providers(), authState: await proxy.authState(),
      mintTicket: await proxy.mintTicket(), socketPrep: await proxy.socketPrep(),
      request: await proxy.request('POST', '/api/example', { message: 'hello' })
    } satisfies Record<keyof HostApi, unknown>
    expectNoSecrets([results, received])
    // §5.1 explicitly accepts the user's pasted token as input; it is never returned.
    expect(sent.filter(call => call.method === 'signInWithToken')).toEqual([
      { hostId: CONFIG.id, method: 'signInWithToken', args: [TEST_TOKEN] }
    ])
    expectNoSecrets(sent.filter(call => call.method !== 'signInWithToken'))
    expect(results.request).toEqual({
      sessions: ['s-1'], echo: ['***', '***', '***'], user_id: 'user-1', provider: 'password',
      access_token: '***', refresh_token: '***'
    })
    expect(registerSocketHeaders).toHaveBeenCalledWith('wss://host.example/team/hermes/api/ws', {
      'CF-Access-Client-Secret': HEADER
    })
    expect(results.socketPrep).toEqual({
      url: 'wss://host.example/team/hermes/api/ws?profile=work+%2F%3F%26%3D%C3%A9', headers: {}
    })
    expect(store.values.get(`hermes.auth.${CONFIG.id}`)).toContain(REFRESH)
  })

  it('allows the documented URL-token fallback while keeping headers in main', async () => {
    const { proxy, transport, received, registerSocketHeaders } = desktop()
    transport.answer(jsonResponse(200, { user_id: 'user-1', provider: 'session' }))
    await proxy.signInWithToken(TEST_TOKEN)
    transport.answer(jsonResponse(404, {}), jsonResponse(401, {}))
    expect(await proxy.mintTicket()).toEqual({ kind: 'urlToken' })
    const prep = await proxy.socketPrep()
    expect(new URL(prep.url).searchParams.get('token')).toBe(TEST_TOKEN)
    expectNoSecrets({ ...prep, url: 'the documented exception' })
    expectNoSecrets(received.slice(0, -1))
    expect(prep.headers).toEqual({})
    expect(registerSocketHeaders).toHaveBeenCalledWith('wss://host.example/team/hermes/api/ws', {
      'CF-Access-Client-Secret': HEADER
    })
  })

  it.each([
    ['https://host.example/prefix', false, 'wss://host.example/prefix/api/ws'],
    ['http://192.168.1.2:8642/prefix/', true, 'ws://192.168.1.2:8642/prefix/api/ws']
  ])('registers headers for %s before resolving socketPrep', async (baseUrl, allowCleartext, prefix) => {
    const { proxy, registerSocketHeaders } = desktop({ ...CONFIG, baseUrl, allowCleartext })
    let finish: () => void = () => { throw new Error('Registration not started') }
    registerSocketHeaders.mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
    const settled = vi.fn()
    const pending = proxy.socketPrep().then(prep => { settled(); return prep })
    await vi.waitFor(() => expect(registerSocketHeaders).toHaveBeenCalledOnce())
    expect(settled).not.toHaveBeenCalled()
    finish()
    expect(await pending).toMatchObject({ headers: {} })
    expect(registerSocketHeaders).toHaveBeenCalledWith(prefix, { 'CF-Access-Client-Secret': HEADER })
  })

  it('applies the cleartext gate before revealing or registering desktop headers', async () => {
    const reveal = vi.spyOn(CONFIG.customHeaders[0]!.value, 'reveal')
    const { proxy, registerSocketHeaders, received } = desktop({ ...CONFIG, baseUrl: 'http://public.example' })
    expect((await failure(proxy.socketPrep())).detail).toEqual({ kind: 'cleartextRefused' })
    expect(reveal).not.toHaveBeenCalled()
    expect(registerSocketHeaders).not.toHaveBeenCalled()
    expectNoSecrets(received)
  })

  it.each([false, true])('sanitizes header registration failures (async: %s)', async asynchronous => {
    const { proxy, registerSocketHeaders, received } = desktop()
    registerSocketHeaders.mockImplementation(() => {
      const error = new HermesError({ kind: 'unreachable', cause: `${HEADER} ${TEST_TOKEN} ${REFRESH}` })
      if (asynchronous) return Promise.reject(error)
      throw error
    })
    const error = await failure(proxy.socketPrep())
    expect(error.detail).toEqual({ kind: 'unreachable', cause: 'Socket header registration failed' })
    expectNoSecrets([error, received])
  })
})
