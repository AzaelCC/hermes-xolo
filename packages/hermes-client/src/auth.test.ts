// eslint-disable-next-line no-restricted-imports -- tests scan Node's own diagnostic output
import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserLauncher, LoopbackReceiver, Random } from './adapters'
import type { AuthState } from './auth-types'
import { SIGN_IN_TIMEOUT_MS } from './browser-sign-in'
import type { HostConfig } from './config'
import { Credentials } from './credentials'
import { HermesError } from './errors'
import { HostSession } from './host-session'
import { Secret } from './secret'
import { FakeTransport, MemorySecretStore, jsonResponse } from './testing'

const CONFIG: HostConfig = { id: 'host-1', baseUrl: 'https://host.example/prefix', allowCleartext: false, customHeaders: [] }
const KEY = 'hermes.auth.host-1'
const ACCESS = 'access-token-only-in-trusted-runtime'
const REFRESH = 'refresh-token-only-in-trusted-runtime'
const CODE = 'one-time-authorization-code'
const VERIFIER = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'
const STATE = 'ICEiIyQlJicoKSorLC0uLw'
const CHALLENGE = '6oZqdX5MOLq_qBJ8vppAnT4fk6AP8UiP9zX8-Rev_9A'
const ME = { user_id: 'user-1', provider: 'password', display_name: 'Ada', access_token: ACCESS, refresh_token: REFRESH }
const IDENTITY = { userId: 'user-1', provider: 'password', displayName: 'Ada' }
const CALLBACK = `/callback?code=${CODE}&state=${STATE}`

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

async function flush() { for (let index = 0; index < 40; ++index) await Promise.resolve() }
async function failure(promise: Promise<unknown>): Promise<HermesError> {
  const error: unknown = await promise.catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(HermesError)
  return error as HermesError
}

class Receiver implements LoopbackReceiver {
  readonly start = vi.fn(async (_page: string) => 42317)
  readonly stop = vi.fn(() => {})
  readonly timeouts: number[] = []
  #targets: string[] = []
  #pending: ((target: string) => void) | undefined
  push(target: string) {
    if (this.#pending) { const done = this.#pending; this.#pending = undefined; done(target) }
    else this.#targets.push(target)
  }
  async next(timeoutMs: number): Promise<string> {
    this.timeouts.push(timeoutMs)
    const target = this.#targets.shift()
    if (target !== undefined) return target
    return new Promise(resolve => { this.#pending = resolve })
  }
}

function browserHost(...answers: ConstructorParameters<typeof FakeTransport>) {
  const receiver = new Receiver()
  const browser: BrowserLauncher = { open: vi.fn(), close: vi.fn() }
  const random: Random = {
    bytes: vi.fn((n: number) => Uint8Array.from({ length: n }, (_, index) => index + (n === 16 ? 32 : 0))),
    sha256: vi.fn(async () => Uint8Array.from([
      234, 134, 106, 117, 126, 76, 56, 186, 191, 168, 18, 124, 190, 154, 64, 157,
      62, 31, 147, 160, 15, 241, 72, 143, 247, 53, 252, 249, 23, 175, 255, 208
    ]))
  }
  const transport = new FakeTransport(...answers)
  const store = new MemorySecretStore()
  const host = new HostSession(CONFIG, { transport, secretStore: store, receiver, browser, random })
  return { host, transport, store, receiver, browser, random }
}

function tokenResponse(access = ACCESS, refresh = REFRESH, expiresAt = Date.now() + 120_000) {
  return jsonResponse(200, {
    access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_at: expiresAt / 1000,
    provider: 'password', user_id: 'user-1'
  })
}

function credentials(options: { method?: 'browser' | 'sessionToken'; expiresAt?: number } = {}) {
  const store = new MemorySecretStore()
  const transport = new FakeTransport()
  store.values.set(KEY, JSON.stringify({
    method: options.method ?? 'browser', accessToken: ACCESS, refreshToken: REFRESH,
    expiresAt: options.expiresAt ?? Date.now() + 120_000, provider: 'password', userId: 'user-1'
  }))
  return { credentials: new Credentials(CONFIG, transport, store), store, transport }
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T12:00:00Z')) })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('browser sign-in', () => {
  it('opens the exact prefixed URL, checks the PKCE digest input, stores and confirms /me', async () => {
    const { host, receiver, browser, transport, random, store } = browserHost(tokenResponse(), jsonResponse(200, ME))
    const events: AuthState[] = []
    host.onAuthState(state => events.push(state))
    receiver.push(CALLBACK)
    expect(await host.signInWithBrowser('password')).toEqual(IDENTITY)
    expect(browser.open).toHaveBeenCalledWith(`https://host.example/prefix/auth/native/authorize?provider=password&code_challenge=${CHALLENGE}&code_challenge_method=S256&redirect_uri=http%3A%2F%2F127.0.0.1%3A42317%2Fcallback&state=${STATE}`)
    expect(random.bytes).toHaveBeenNthCalledWith(1, 32)
    expect(random.bytes).toHaveBeenNthCalledWith(2, 16)
    expect(random.sha256).toHaveBeenCalledWith(Uint8Array.from(VERIFIER, char => char.charCodeAt(0)))
    expect(receiver.start).toHaveBeenCalledWith(expect.stringContaining('Signed in, return to Xolo'))
    expect(receiver.stop).toHaveBeenCalledTimes(1)
    expect(browser.close).toHaveBeenCalledTimes(1)
    expect(transport.requests).toMatchObject([
      { method: 'POST', url: 'https://host.example/prefix/auth/native/token', body: JSON.stringify({ code: CODE, code_verifier: VERIFIER }) },
      { method: 'GET', url: 'https://host.example/prefix/api/auth/me', headers: { Authorization: `Bearer ${ACCESS}` } }
    ])
    expect(JSON.parse(store.values.get(KEY)!)).toEqual({
      method: 'browser', accessToken: ACCESS, refreshToken: REFRESH, expiresAt: Date.now() + 120_000,
      provider: 'password', userId: 'user-1'
    })
    expect(await host.authState()).toEqual({ kind: 'signedIn', identity: IDENTITY })
    expect(events).toEqual([{ kind: 'signedIn', identity: IDENTITY }])
    for (const secret of [ACCESS, REFRESH, VERIFIER, STATE, CODE]) {
      expect(JSON.stringify(events) + inspect(host, { showHidden: true, depth: 10 })).not.toContain(secret)
    }
    expect(vi.getTimerCount()).toBe(0)
  })

  it('omits provider for the host chooser and ignores stray, malformed and wrong-state requests', async () => {
    const { host, receiver, browser, transport } = browserHost(tokenResponse(), jsonResponse(200, ME))
    for (const target of [
      '/favicon.ico', `/other?code=${CODE}&state=${STATE}`, `/a/../callback?code=${CODE}&state=${STATE}`,
      `http://attacker/callback?code=${CODE}&state=${STATE}`, `/callback?code=${CODE}&state=wrong`,
      `/callback?error=denied&state=wrong`, `/callback?code=${CODE}&state=${STATE}&state=${STATE}`
    ]) receiver.push(target)
    const pending = host.signInWithBrowser()
    await flush()
    expect(transport.requests).toHaveLength(0)
    expect(browser.open).toHaveBeenCalledWith(expect.not.stringContaining('provider='))
    receiver.push(CALLBACK)
    expect(await pending).toEqual(IDENTITY)
  })

  it.each([
    `/callback?error=${ACCESS}&error_description=${REFRESH}&state=${STATE}`,
    `/callback?state=${STATE}`, `/callback?code=a&code=b&state=${STATE}`
  ])('reports a generic callback failure for %s', async target => {
    const { host, receiver, browser, transport } = browserHost()
    receiver.push(target)
    const error = await failure(host.signInWithBrowser())
    expect(error.message).toBe('Sign-in failed; try again')
    expect(transport.requests).toHaveLength(0)
    expect(receiver.stop).toHaveBeenCalledTimes(1)
    expect(browser.close).toHaveBeenCalledTimes(1)
  })

  it.each([
    jsonResponse(400, { detail: `${CODE} ${VERIFIER} ${STATE} ${ACCESS} ${REFRESH}` }),
    jsonResponse(200, { access_token: ACCESS, refresh_token: REFRESH }),
    new Error(`${CODE} ${VERIFIER} ${STATE} ${ACCESS} ${REFRESH}`)
  ])('hides failed-exchange details from errors and logs', async answer => {
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')]
    const { host, receiver, store } = browserHost(answer)
    receiver.push(CALLBACK)
    const error = await failure(host.signInWithBrowser())
    expect(error.detail).toEqual({ kind: 'signInFailed' })
    const output = String(error) + error.stack + JSON.stringify(error) + inspect(error, { showHidden: true }) +
      JSON.stringify(spies.map(spy => spy.mock.calls))
    for (const secret of [CODE, VERIFIER, STATE, ACCESS, REFRESH]) expect(output).not.toContain(secret)
    expect(store.values.has(KEY)).toBe(false)
  })

  it('aborts the receiver, closes the browser and releases the sign-in lock', async () => {
    const { host, receiver, browser } = browserHost()
    const controller = new AbortController()
    const result = failure(host.signInWithBrowser(undefined, controller.signal))
    await flush()
    expect((await failure(host.signInWithBrowser())).detail.kind).toBe('signInFailed')
    controller.abort()
    expect((await result).detail.kind).toBe('signInFailed')
    expect(receiver.stop).toHaveBeenCalledTimes(1)
    expect(browser.close).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    const again = failure(host.signInWithBrowser())
    await flush()
    await host.signOut()
    await again
    expect(receiver.start).toHaveBeenCalledTimes(2)
  })

  it('cancels an active flow without signing out and ignores its callback even on the reused receiver', async () => {
    const { host, store, receiver, browser, random, transport } = browserHost(tokenResponse(), jsonResponse(200, ME))
    const onAuthState = vi.fn()
    host.onAuthState(onAuthState)
    const first = failure(host.signInWithBrowser())
    await flush()

    await host.cancelSignIn()
    expect(receiver.stop).toHaveBeenCalledOnce()
    expect(browser.close).toHaveBeenCalledOnce()
    expect((await first).detail.kind).toBe('signInAborted')
    expect(onAuthState).not.toHaveBeenCalled()

    // The same receiver and port may handle a callback with the previous attempt's state.
    receiver.push(CALLBACK)
    vi.mocked(random.bytes).mockImplementation(n => new Uint8Array(n).fill(1))
    const second = host.signInWithBrowser()
    await flush()
    receiver.push(CALLBACK)
    await flush()
    expect(transport.requests).toHaveLength(0)
    expect(store.values.has(KEY)).toBe(false)
    const url = vi.mocked(browser.open).mock.lastCall?.[0]
    expect(url).toBeDefined()
    const state = new URL(url ?? '').searchParams.get('state')
    expect(state).not.toBe(STATE)
    receiver.push(`/callback?code=${CODE}&state=${state}`)
    expect(await second).toEqual(IDENTITY)
  })

  it('does nothing when no flow is pending and preserves a stored session', async () => {
    const { host, store, receiver, browser } = browserHost()
    const saved = JSON.stringify({ method: 'sessionToken', accessToken: ACCESS })
    store.values.set(KEY, saved)
    const writes = vi.spyOn(store, 'set')
    const deletes = vi.spyOn(store, 'delete')

    await host.cancelSignIn()

    expect(store.values.get(KEY)).toBe(saved)
    expect(writes).not.toHaveBeenCalled()
    expect(deletes).not.toHaveBeenCalled()
    expect(receiver.stop).not.toHaveBeenCalled()
    expect(browser.close).not.toHaveBeenCalled()
  })

  it('waits for a receiver that binds after explicit cancellation', async () => {
    const { host, receiver, browser } = browserHost()
    const started = deferred<number>()
    receiver.start.mockReturnValueOnce(started.promise)
    const first = failure(host.signInWithBrowser())
    await flush()
    const settled = vi.fn()
    const cancel = host.cancelSignIn().then(settled)
    await flush()
    expect(settled).not.toHaveBeenCalled()

    started.resolve(42317)
    await cancel
    expect((await first).detail.kind).toBe('signInAborted')
    expect(receiver.stop).toHaveBeenCalledTimes(2)
    expect(browser.open).not.toHaveBeenCalled()
    const second = failure(host.signInWithBrowser())
    await flush()
    expect(browser.open).toHaveBeenCalledOnce()
    await host.cancelSignIn()
    expect((await second).detail.kind).toBe('signInAborted')
  })

  it('waits for pending credential writes to be rolled back before releasing the flow', async () => {
    const { host, store, receiver, transport } = browserHost(tokenResponse(), jsonResponse(200, ME))
    const writing = deferred<void>()
    const originalSet = store.set.bind(store)
    vi.spyOn(store, 'set').mockImplementationOnce(async (key, value) => {
      await writing.promise
      await originalSet(key, value)
    })
    const onAuthState = vi.fn()
    host.onAuthState(onAuthState)
    receiver.push(CALLBACK)
    const pending = failure(host.signInWithBrowser())
    await flush()
    expect(store.set).toHaveBeenCalledOnce()
    const settled = vi.fn()
    const cancel = host.cancelSignIn().then(settled)
    await flush()
    expect(settled).not.toHaveBeenCalled()

    writing.resolve(undefined)
    await cancel
    expect((await pending).detail.kind).toBe('signInAborted')
    expect(store.values.has(KEY)).toBe(false)
    expect(onAuthState).not.toHaveBeenCalled()
    expect(transport.requests).toHaveLength(1)
    expect(await host.signInWithToken(ACCESS)).toEqual(IDENTITY)
  })

  it('does no work for an already aborted signal', async () => {
    const { host, receiver, browser } = browserHost()
    const controller = new AbortController()
    controller.abort()
    await failure(host.signInWithBrowser(undefined, controller.signal))
    expect(receiver.start).not.toHaveBeenCalled()
    expect(browser.open).not.toHaveBeenCalled()
  })

  it('stops a receiver that binds after cancellation', async () => {
    const { host, receiver, browser } = browserHost()
    const started = deferred<number>()
    receiver.start.mockImplementation(() => started.promise)
    const controller = new AbortController()
    const result = failure(host.signInWithBrowser(undefined, controller.signal))
    await flush()
    controller.abort()
    await result
    // Reusing the adapter before the old bind finishes would let late cleanup stop a new flow.
    expect((await failure(host.signInWithBrowser())).detail.kind).toBe('signInFailed')
    expect(receiver.start).toHaveBeenCalledTimes(1)
    started.resolve(42317)
    await flush()
    expect(receiver.stop).toHaveBeenCalledTimes(2)
    expect(browser.open).not.toHaveBeenCalled()
  })

  it.each(['callback', 'exchange', 'confirmation'] as const)('enforces the 10-minute deadline during %s', async stage => {
    const { host, receiver, transport, store } = browserHost()
    if (stage === 'exchange') transport.answer(() => new Promise(() => {}))
    if (stage === 'confirmation') transport.answer(tokenResponse(), () => new Promise(() => {}))
    const result = failure(host.signInWithBrowser())
    await flush()
    await vi.advanceTimersByTimeAsync(SIGN_IN_TIMEOUT_MS - 1)
    expect(receiver.stop).not.toHaveBeenCalled()
    if (stage !== 'callback') {
      receiver.push(CALLBACK)
      await flush()
    }
    await vi.advanceTimersByTimeAsync(1)
    expect((await result).detail.kind).toBe('timeout')
    await flush()
    expect(store.values.has(KEY)).toBe(false)
  })

  it('includes the stored-state check in the browser sign-in deadline', async () => {
    const { host, store, receiver, browser, transport } = browserHost()
    vi.spyOn(store, 'get').mockImplementation(() => new Promise(() => {}))
    const result = failure(host.signInWithBrowser())
    await vi.advanceTimersByTimeAsync(SIGN_IN_TIMEOUT_MS)
    expect((await result).detail.kind).toBe('timeout')
    expect(receiver.start).not.toHaveBeenCalled()
    expect(browser.open).not.toHaveBeenCalled()
    expect(transport.requests).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels an in-flight exchange on abort without storing tokens', async () => {
    const late = deferred<ReturnType<typeof tokenResponse>>()
    const { host, receiver, transport, store } = browserHost(() => late.promise)
    receiver.push(CALLBACK)
    const controller = new AbortController()
    const result = failure(host.signInWithBrowser(undefined, controller.signal))
    await flush()
    controller.abort()
    await result
    expect(transport.requests[0]?.signal.aborted).toBe(true)
    late.resolve(tokenResponse())
    await flush()
    expect(store.values.has(KEY)).toBe(false)
  })

  it('refuses cleartext before starting any sign-in adapter', async () => {
    const receiver = new Receiver()
    const host = new HostSession({ ...CONFIG, baseUrl: 'http://public.example' }, {
      transport: new FakeTransport(), secretStore: new MemorySecretStore(), receiver,
      browser: { open: vi.fn(), close: vi.fn() }, random: { bytes: vi.fn(), sha256: vi.fn() }
    })
    expect((await failure(host.signInWithBrowser())).detail.kind).toBe('cleartextRefused')
    expect(receiver.start).not.toHaveBeenCalled()
  })
})

describe('session-token sign-in, auth state and local sign-out', () => {
  it('confirms and persists a session token without refresh, then deletes it locally', async () => {
    const store = new MemorySecretStore()
    const transport = new FakeTransport(jsonResponse(200, ME))
    const host = new HostSession(CONFIG, { transport, secretStore: store })
    const events: AuthState[] = []
    const unsubscribe = host.onAuthState(state => events.push(state))
    expect(await host.signInWithToken(ACCESS)).toEqual(IDENTITY)
    expect(JSON.parse(store.values.get(KEY)!)).toEqual({
      method: 'sessionToken', accessToken: ACCESS, provider: 'password', userId: 'user-1'
    })
    // Subscribers and callers cannot mutate the stored state.
    const state = await host.authState()
    if (state.kind === 'signedIn') state.identity.userId = 'changed'
    expect(await host.authState()).toEqual({ kind: 'signedIn', identity: IDENTITY })
    unsubscribe()
    await host.signOut()
    expect(store.values.has(KEY)).toBe(false)
    expect(await host.authState()).toEqual({ kind: 'signedOut' })
    expect(events).toHaveLength(1)
    expect(transport.requests).toHaveLength(1) // no /auth/logout
  })

  it('does not save an empty token or retain a rejected token', async () => {
    const { host, transport, store } = browserHost(jsonResponse(401, { detail: ACCESS }))
    expect((await failure(host.signInWithToken(''))).detail.kind).toBe('signInFailed')
    expect(transport.requests).toHaveLength(0)
    expect((await failure(host.signInWithToken(ACCESS))).detail.kind).toBe('sessionExpired')
    expect(store.values.has(KEY)).toBe(false)
    expect(await host.authState()).toEqual({ kind: 'signedOut' })
  })

  it.each(['invalid JSON', '{}', 'null', '[]',
    JSON.stringify({ method: 'browser', accessToken: 3 }),
    JSON.stringify({ method: 'browser', accessToken: ACCESS, expiresAt: 'tomorrow' }),
    JSON.stringify({ method: 'browser', accessToken: ACCESS, refreshToken: {} })
  ])('deletes an unreadable stored session: %s', async raw => {
    const store = new MemorySecretStore()
    store.values.set(KEY, raw)
    const host = new HostSession(CONFIG, { transport: new FakeTransport(), secretStore: store })
    expect(await host.authState()).toEqual({ kind: 'signedOut' })
    expect(store.values.has(KEY)).toBe(false)
  })

  it('deletes an undecryptable session and sanitizes storage failures', async () => {
    const store = new MemorySecretStore()
    const deletion = vi.spyOn(store, 'delete')
    vi.spyOn(store, 'get').mockRejectedValue(new Error(ACCESS))
    const host = new HostSession(CONFIG, { transport: new FakeTransport(), secretStore: store })
    expect(await host.authState()).toEqual({ kind: 'signedOut' })
    expect(deletion).toHaveBeenCalledWith(KEY)
    vi.spyOn(store, 'set').mockRejectedValue(new Error(REFRESH))
    const error = await failure(host.signInWithToken(ACCESS))
    expect(error.message).not.toContain(ACCESS)
    expect(error.message).not.toContain(REFRESH)
  })

  it.each(['undecryptable', 'invalid JSON'])('retries loading after %s cleanup fails, then signs in', async source => {
    const store = new MemorySecretStore()
    store.values.set(KEY, 'invalid JSON')
    const get = vi.spyOn(store, 'get')
    if (source === 'undecryptable') get.mockRejectedValueOnce(new Error(ACCESS))
    const deletion = vi.spyOn(store, 'delete').mockRejectedValueOnce(new Error(REFRESH))
    const transport = new FakeTransport(jsonResponse(200, ME))
    const host = new HostSession(CONFIG, { transport, secretStore: store })
    const failures = await Promise.all([failure(host.authState()), failure(host.authState())])
    expect(get).toHaveBeenCalledTimes(1)
    expect(deletion).toHaveBeenCalledTimes(1)
    for (const error of failures) {
      expect(error.detail).toEqual({ kind: 'unreachable', cause: 'credential storage failed' })
      expect(String(error) + JSON.stringify(error)).not.toContain(ACCESS)
      expect(String(error) + JSON.stringify(error)).not.toContain(REFRESH)
    }
    expect(await host.signInWithToken(ACCESS)).toEqual(IDENTITY)
    expect(get).toHaveBeenCalledTimes(2)
    expect(deletion).toHaveBeenCalledTimes(2)
    expect(await host.authState()).toEqual({ kind: 'signedIn', identity: IDENTITY })
    expect(JSON.parse(store.values.get(KEY)!)).toMatchObject({ accessToken: ACCESS })
  })

  it('refuses both sign-in methods while signed in and preserves the working session', async () => {
    const { host, transport, store, receiver, browser, random } = browserHost(jsonResponse(200, ME))
    expect(await host.signInWithToken(ACCESS)).toEqual(IDENTITY)
    const stored = store.values.get(KEY)
    const events: AuthState[] = []
    host.onAuthState(state => events.push(state))
    expect((await failure(host.signInWithToken('mistyped-token'))).detail.kind).toBe('signInFailed')
    expect((await failure(host.signInWithBrowser())).detail.kind).toBe('signInFailed')
    expect(store.values.get(KEY)).toBe(stored)
    expect(await host.authState()).toEqual({ kind: 'signedIn', identity: IDENTITY })
    expect(events).toEqual([])
    expect(transport.requests).toHaveLength(1)
    expect(receiver.start).not.toHaveBeenCalled()
    expect(browser.open).not.toHaveBeenCalled()
    expect(random.bytes).not.toHaveBeenCalled()
    // Explicit sign-out allows a new sign-in.
    await host.signOut()
    transport.answer(jsonResponse(200, ME))
    expect(await host.signInWithToken(ACCESS)).toEqual(IDENTITY)
  })

  it('cannot complete confirmation after sign-out', async () => {
    const late = deferred<ReturnType<typeof jsonResponse>>()
    const { host, transport, store } = browserHost(() => late.promise)
    const result = failure(host.signInWithToken(ACCESS))
    await flush()
    await host.signOut()
    expect(transport.requests[0]?.signal.aborted).toBe(true)
    late.resolve(jsonResponse(200, ME))
    await result
    expect(store.values.has(KEY)).toBe(false)
    expect(await host.authState()).toEqual({ kind: 'signedOut' })
  })
})

describe('Credentials', () => {
  it('refreshes on demand at 60 seconds, coalesces callers, and saves the rotated token', async () => {
    const { credentials: auth, transport, store } = credentials()
    expect((await auth.bearer()).reveal()).toBe(ACCESS)
    await vi.advanceTimersByTimeAsync(59_999)
    expect((await auth.bearer()).reveal()).toBe(ACCESS)
    expect(transport.requests).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    transport.answer(tokenResponse('rotated-access', 'rotated-refresh'))
    const results = await Promise.all(Array.from({ length: 12 }, () => auth.bearer()))
    expect(results.every(token => token.reveal() === 'rotated-access')).toBe(true)
    expect(transport.requests).toHaveLength(1)
    expect(JSON.parse(transport.requests[0]!.body!)).toEqual({ refresh_token: REFRESH, provider: 'password' })
    expect(JSON.parse(store.values.get(KEY)!)).toMatchObject({ accessToken: 'rotated-access', refreshToken: 'rotated-refresh' })
    // A new owner reads the rotated session from the protected store.
    const restarted = new Credentials(CONFIG, new FakeTransport(), store)
    expect((await restarted.bearer()).reveal()).toBe('rotated-access')
    expect(await restarted.authState()).toEqual({ kind: 'signedIn', identity: { userId: 'user-1', provider: 'password' } })
  })

  it('clears session_expired and publishes signedOut', async () => {
    const { credentials: auth, transport, store } = credentials({ expiresAt: Date.now() })
    const states: AuthState[] = []
    auth.onAuthState(state => states.push(state))
    transport.answer(jsonResponse(401, { error: 'session_expired', detail: REFRESH }))
    expect((await failure(auth.bearer())).detail.kind).toBe('sessionExpired')
    expect(store.values.has(KEY)).toBe(false)
    expect(states.at(-1)).toEqual({ kind: 'signedOut' })
  })

  it('keeps tokens on 503 and retries successfully on the next call', async () => {
    const { credentials: auth, transport, store } = credentials({ expiresAt: Date.now() })
    const original = store.values.get(KEY)
    transport.answer(jsonResponse(503, { detail: REFRESH }), tokenResponse('next-access', 'next-refresh'))
    expect((await failure(auth.bearer())).detail).toEqual({ kind: 'unreachable', cause: 'sign-in provider unavailable' })
    expect(store.values.get(KEY)).toBe(original)
    expect((await auth.authState()).kind).toBe('signedIn')
    expect((await auth.bearer()).reveal()).toBe('next-access')
  })

  it('refreshes once after a 401 and retries once with the new bearer', async () => {
    const { credentials: auth, transport } = credentials()
    transport.answer(jsonResponse(401, {}), tokenResponse('next-access', 'next-refresh'), jsonResponse(200, { ok: true }))
    expect(await auth.request({ method: 'GET', path: '/api/example' })).toEqual({ ok: true })
    expect(transport.requests.map(request => request.headers.Authorization)).toEqual([`Bearer ${ACCESS}`, undefined, 'Bearer next-access'])
  })

  it('expires after the retry also returns 401', async () => {
    const { credentials: auth, transport, store } = credentials()
    transport.answer(jsonResponse(401, {}), tokenResponse(), jsonResponse(401, { error: 'session_expired' }))
    expect((await failure(auth.request({ method: 'GET', path: '/api/example' }))).detail.kind).toBe('sessionExpired')
    expect(transport.requests).toHaveLength(3)
    expect(store.values.has(KEY)).toBe(false)
    expect(await auth.authState()).toEqual({ kind: 'expired' })
  })

  it('never refreshes a session token, even if the stored record includes refresh metadata', async () => {
    const { credentials: auth, transport, store } = credentials({ method: 'sessionToken', expiresAt: 1 })
    expect((await auth.bearer()).reveal()).toBe(ACCESS)
    transport.answer(jsonResponse(401, {}))
    expect((await failure(auth.request({ method: 'GET', path: '/api/example' }))).detail.kind).toBe('sessionExpired')
    expect(transport.requests).toHaveLength(1)
    expect(store.values.has(KEY)).toBe(false)
  })

  it('coalesces concurrent 401s and reuses the rotated token for a late old 401', async () => {
    const { credentials: auth, transport } = credentials()
    const late = deferred<ReturnType<typeof jsonResponse>>()
    const rotation = deferred<ReturnType<typeof tokenResponse>>()
    transport.answer(() => late.promise, jsonResponse(401, {}), jsonResponse(401, {}), () => rotation.promise,
      jsonResponse(200, { ok: true }), jsonResponse(200, { ok: true }), jsonResponse(200, { ok: true }))
    const first = auth.request({ method: 'GET', path: '/api/first' })
    const second = auth.request({ method: 'GET', path: '/api/second' })
    const third = auth.request({ method: 'GET', path: '/api/third' })
    await flush()
    rotation.resolve(tokenResponse('next-access', 'next-refresh'))
    await Promise.all([second, third])
    late.resolve(jsonResponse(401, {}))
    await first
    expect(transport.requests.filter(request => request.url.endsWith('/auth/native/refresh'))).toHaveLength(1)
  })

  it('does not restore a session from a refresh that finishes after sign-out', async () => {
    const { credentials: auth, transport, store } = credentials({ expiresAt: Date.now() })
    const late = deferred<ReturnType<typeof tokenResponse>>()
    transport.answer(() => late.promise)
    const pending = failure(auth.bearer())
    await flush()
    await auth.signOut()
    late.resolve(tokenResponse('next-access', 'next-refresh'))
    expect((await pending).detail.kind).toBe('sessionExpired')
    expect(store.values.has(KEY)).toBe(false)
    expect(await auth.authState()).toEqual({ kind: 'signedOut' })
  })

  it('serializes a refresh write and sign-out deletion', async () => {
    const { credentials: auth, transport, store } = credentials({ expiresAt: Date.now() })
    const writing = deferred<void>()
    const originalSet = store.set.bind(store)
    vi.spyOn(store, 'set').mockImplementation(async (key, value) => { await writing.promise; await originalSet(key, value) })
    transport.answer(tokenResponse())
    const pending = failure(auth.bearer())
    await flush()
    const signingOut = auth.signOut()
    await flush()
    writing.resolve()
    await signingOut
    await pending
    expect(store.values.has(KEY)).toBe(false)
  })

  it('rejects an invalid authenticated path before even attempting an early refresh', async () => {
    const { credentials: auth, transport } = credentials({ expiresAt: Date.now() })
    expect((await failure(auth.request({ method: 'GET', path: '//attacker.example' }))).detail.kind).toBe('invalidPath')
    expect(transport.requests).toHaveLength(0)
  })

  it('refuses a direct sign-in while an existing session is stored', async () => {
    const { credentials: auth, store, transport } = credentials()
    const stored = store.values.get(KEY)
    expect((await failure(auth.signIn({ method: 'sessionToken', accessToken: new Secret('mistyped-token') }))).detail.kind).toBe('signInFailed')
    expect(store.values.get(KEY)).toBe(stored)
    expect((await auth.bearer()).reveal()).toBe(ACCESS)
    expect((await auth.authState()).kind).toBe('signedIn')
    expect(transport.requests).toHaveLength(0)
  })

  it('does not hand out a candidate bearer while confirmation is pending', async () => {
    const store = new MemorySecretStore()
    const confirmation = deferred<ReturnType<typeof jsonResponse>>()
    const transport = new FakeTransport(() => confirmation.promise)
    const auth = new Credentials(CONFIG, transport, store)
    const signingIn = auth.signIn({ method: 'sessionToken', accessToken: new Secret(ACCESS) })
    await flush()
    expect(await auth.authState()).toEqual({ kind: 'signedOut' })
    expect((await failure(auth.bearer())).detail.kind).toBe('sessionExpired')
    expect((await failure(auth.request({ method: 'GET', path: '/api/example' }))).detail.kind).toBe('sessionExpired')
    expect(transport.requests).toHaveLength(1)
    confirmation.resolve(jsonResponse(200, ME))
    expect(await signingIn).toEqual(IDENTITY)
    expect((await auth.bearer()).reveal()).toBe(ACCESS)
  })

  it('keeps credential adapters out of diagnostic output', async () => {
    const { credentials: auth } = credentials()
    await auth.bearer()
    for (const secret of [ACCESS, REFRESH]) {
      expect(inspect(auth, { showHidden: true, depth: 10 }) + JSON.stringify(auth)).not.toContain(secret)
    }
  })

  it('redacts both access and refresh tokens from transport errors without losing the session', async () => {
    const { credentials: auth, transport, store } = credentials({ expiresAt: Date.now() })
    transport.answer(new Error(`failed ${ACCESS} ${REFRESH}`))
    const error = await failure(auth.bearer())
    const output = String(error) + JSON.stringify(error) + inspect(error, { showHidden: true })
    expect(output).not.toContain(ACCESS)
    expect(output).not.toContain(REFRESH)
    expect(store.values.has(KEY)).toBe(true)
  })
})
