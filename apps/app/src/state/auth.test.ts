import { HermesError, type AuthState, type Identity } from '@xolo/hermes-client/host'
import { expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { createAuthStore } from './auth'

it('tracks auth by host and gives newer auth events precedence over a pending read', async () => {
  const { api, host, emitAuth } = fakeAppApi()
  const pending = Promise.withResolvers<AuthState>()
  host.authState.mockReturnValueOnce(pending.promise)
  const store = createAuthStore(api)
  const stop = store.start()
  const load = store.load(testHost.id)
  const identity = { userId: 'tester', provider: 'basic' }

  emitAuth(testHost.id, { kind: 'signedIn', identity })
  emitAuth('other-host', { kind: 'expired' })
  pending.resolve({ kind: 'signedOut' })
  await load

  expect(store.getState().byHost).toEqual(new Map([
    [testHost.id, { kind: 'signedIn', identity }],
    ['other-host', { kind: 'expired' }]
  ]))
  stop()
  emitAuth(testHost.id, { kind: 'expired' })
  expect(store.getState().byHost.get(testHost.id)?.kind).toBe('signedIn')
})

it('shares the browser receiver but lets a different host sign in with a token', async () => {
  const { api, host } = fakeAppApi()
  const store = createAuthStore(api)
  const browser = Promise.withResolvers<Identity>()
  const token = Promise.withResolvers<Identity>()
  host.signInWithBrowser.mockReturnValue(browser.promise)
  host.signInWithToken.mockReturnValue(token.promise)
  const snapshots = vi.fn(() => [...store.getState().byHost])
  const unsubscribe = store.subscribe(snapshots)

  const first = store.signInWithBrowser(testHost.id, 'basic')
  await store.signInWithBrowser('other-host', 'basic')
  expect(host.signInWithBrowser).toHaveBeenCalledExactlyOnceWith('basic')
  await store.signInWithToken(testHost.id, 'blocked-token')
  expect(host.signInWithToken).not.toHaveBeenCalled()

  const second = store.signInWithToken('other-host', 'fake-token-for-test')
  expect(host.signInWithToken).toHaveBeenCalledExactlyOnceWith('fake-token-for-test')
  expect(store.getState().signingIn).toEqual(new Map([[testHost.id, 'browser'], ['other-host', 'token']]))
  const identity = { userId: 'tester', provider: 'basic' }
  token.resolve(identity)
  await second
  expect(store.getState().signingIn).toEqual(new Map([[testHost.id, 'browser']]))
  browser.resolve(identity)
  await first
  expect(store.getState().signingIn.size).toBe(0)
  expect(JSON.stringify(snapshots.mock.results)).not.toContain('fake-token-for-test')
  unsubscribe()
})

it.each(['browser', 'token'] as const)('allows a %s retry as soon as browser cancellation completes', async method => {
  const { api, host } = fakeAppApi()
  const store = createAuthStore(api)
  const browser = Promise.withResolvers<Identity>()
  const cancellation = Promise.withResolvers<void>()
  host.signInWithBrowser.mockReturnValueOnce(browser.promise)
  host.cancelSignIn.mockReturnValue(cancellation.promise)
  const first = store.signInWithBrowser(testHost.id, 'basic')

  await store.cancelSignIn('other-host')
  expect(host.cancelSignIn).not.toHaveBeenCalled()
  const cancel = store.cancelSignIn(testHost.id)
  cancellation.resolve()
  await Promise.resolve()
  await store.signInWithBrowser('other-host', 'basic')
  expect(host.signInWithBrowser).toHaveBeenCalledOnce()
  expect(store.getState().signingIn.get(testHost.id)).toBe('browser')
  browser.reject(new HermesError({ kind: 'signInAborted' }))
  await cancel

  await expect(first).resolves.toBeUndefined()
  expect(store.getState().signingIn.size).toBe(0)
  const identity = { userId: 'tester', provider: 'basic' }
  if (method === 'browser') {
    host.signInWithBrowser.mockResolvedValueOnce(identity)
    await store.signInWithBrowser(testHost.id, 'basic')
    expect(host.signInWithBrowser).toHaveBeenCalledTimes(2)
  } else {
    host.signInWithToken.mockResolvedValueOnce(identity)
    await store.signInWithToken(testHost.id, 'fake-token-for-test')
    expect(host.signInWithToken).toHaveBeenCalledExactlyOnceWith('fake-token-for-test')
  }
  expect(store.getState().byHost.get(testHost.id)).toEqual({ kind: 'signedIn', identity })
})
