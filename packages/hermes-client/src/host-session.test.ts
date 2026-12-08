import { describe, expect, it } from 'vitest'
import type { HostConfig } from './config'
import { HermesError } from './errors'
import { HostSession } from './host-session'
import { TEST_TOKEN } from './test-token'
import { FakeTransport, MemorySecretStore, jsonResponse } from './testing'

const CONFIG: HostConfig = {
  id: 'host-1',
  baseUrl: 'https://hermes.example/hermes',
  customHeaders: [],
  allowCleartext: false
}

function session(...answers: ConstructorParameters<typeof FakeTransport>) {
  const transport = new FakeTransport(...answers)
  return { transport, host: new HostSession(CONFIG, { transport }) }
}

async function detailOf(promise: Promise<unknown>) {
  const error = await promise.then(() => undefined, (e: unknown) => e)
  expect(error).toBeInstanceOf(HermesError)
  return (error as HermesError).detail
}

describe('status()', () => {
  it('GETs /api/status under the prefix and reads what it needs', async () => {
    const { transport, host } = session(
      jsonResponse(200, {
        version: '0.18.2',
        release_date: '2026-12-01',
        gateway_running: true,
        gateway_state: 'running',
        auth_required: true,
        auth_flows: ['cookie', 'native_pkce', 7],
        active_sessions: 3,
        some_future_field: { nested: true }
      })
    )
    expect(await host.status()).toEqual({
      version: '0.18.2',
      gatewayRunning: true,
      gatewayState: 'running',
      authRequired: true,
      authFlows: ['cookie', 'native_pkce']
    })
    expect(transport.requests).toMatchObject([{ method: 'GET', url: 'https://hermes.example/hermes/api/status' }])
  })

  it('leaves out optional fields of the wrong type', async () => {
    const { host } = session(
      jsonResponse(200, { version: '1', gateway_running: 'yes', gateway_state: null, auth_required: 1, auth_flows: 'cookie' })
    )
    expect(await host.status()).toEqual({ version: '1' })
  })

  it.each([
    ['a list', []],
    ['null', null],
    ['an empty body', ''],
    ['no version', { gateway_running: true }],
    ['a numeric version', { version: 18 }],
    ['an empty version', { version: '' }]
  ])('is malformed for %s', async (_name, body) => {
    const { host } = session(jsonResponse(200, body))
    expect(await detailOf(host.status())).toMatchObject({ kind: 'malformed' })
  })
})

describe('providers()', () => {
  it('GETs /api/auth/providers under the prefix and reads every provider', async () => {
    const { transport, host } = session(
      jsonResponse(200, {
        providers: [
          { name: 'password', display_name: 'Password', supports_password: true, extra: 1 },
          { name: 'github', display_name: 'GitHub', supports_password: false },
          { name: 'oidc' }
        ]
      })
    )
    expect(await host.providers()).toEqual([
      { name: 'password', displayName: 'Password', supportsPassword: true },
      { name: 'github', displayName: 'GitHub', supportsPassword: false },
      { name: 'oidc', displayName: 'oidc', supportsPassword: false }
    ])
    expect(transport.requests).toMatchObject([{ method: 'GET', url: 'https://hermes.example/hermes/api/auth/providers' }])
  })

  it.each(['sessionToken', 'browser'])('authenticates a signed-in %s lookup and redacts echoed credentials', async method => {
    const store = new MemorySecretStore()
    store.values.set(`hermes.auth.${CONFIG.id}`, JSON.stringify({
      method, accessToken: TEST_TOKEN, provider: 'loopback', userId: 'local'
    }))
    const transport = new FakeTransport(jsonResponse(200, {
      providers: [{ name: 'session-token', display_name: `Echo: ${TEST_TOKEN}` }]
    }))
    const host = new HostSession(CONFIG, { transport, secretStore: store })
    expect(await host.providers()).toEqual([
      { name: 'session-token', displayName: 'Echo: ***', supportsPassword: false }
    ])
    expect(transport.requests).toMatchObject([{
      method: 'GET', url: 'https://hermes.example/hermes/api/auth/providers',
      headers: { Authorization: `Bearer ${TEST_TOKEN}` }
    }])
  })

  it('keeps signed-out provider discovery public even with a secret store', async () => {
    const transport = new FakeTransport(jsonResponse(200, { providers: [{ name: 'password' }] }))
    const host = new HostSession(CONFIG, { transport, secretStore: new MemorySecretStore() })
    expect(await host.providers()).toHaveLength(1)
    expect(transport.requests[0]?.headers).not.toHaveProperty('Authorization')
  })

  it('accepts an empty list', async () => {
    const { host } = session(jsonResponse(200, { providers: [] }))
    expect(await host.providers()).toEqual([])
  })

  it('is server 503 when no provider is registered', async () => {
    const { host } = session(jsonResponse(503, { detail: 'no auth providers registered' }))
    expect(await detailOf(host.providers())).toEqual({ kind: 'server', status: 503 })
  })

  it.each([
    ['no list', {}],
    ['an empty body', ''],
    ['a list body', []],
    ['providers not a list', { providers: 'github' }],
    ['a provider without a name', { providers: [{ display_name: 'GitHub' }] }],
    ['a provider that is not an object', { providers: ['github'] }]
  ])('is malformed for %s', async (_name, body) => {
    const { host } = session(jsonResponse(200, body))
    expect(await detailOf(host.providers())).toMatchObject({ kind: 'malformed' })
  })
})
