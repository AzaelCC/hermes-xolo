import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HostSession, Secret, type HostConfig } from '@xolo/hermes-client/host'
import { FakeTransport, MemorySecretStore } from '@xolo/hermes-client/testing'
import { APP_ORIGIN } from './app-protocol'
import {
  SOCKET_HEADERS_TTL_MS, SocketHeaderRegistry, socketEndpoint, upgradeHeaders, type UpgradeDetails
} from './socket-headers'

const ENDPOINT = 'wss://host.example/team/api/ws'
const APP = 7
const BASE = { 'User-Agent': 'Chromium', Upgrade: 'websocket' }

function upgrade(url: string, overrides: Partial<UpgradeDetails> = {}): UpgradeDetails {
  return {
    url,
    resourceType: 'webSocket',
    webContentsId: APP,
    initiatorOrigin: APP_ORIGIN,
    requestHeaders: { ...BASE },
    ...overrides
  }
}

const isApp = (id: number) => id === APP

/** Whether a promise has settled after the queued microtasks ran. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false
  void promise.then(() => { done = true }, () => { done = true })
  await vi.advanceTimersByTimeAsync(0)
  return done
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('socketEndpoint', () => {
  it.each([
    ['wss://host.example/team/api/ws?profile=a&token=t', ENDPOINT],
    ['WSS://HOST.example:443/team/api/ws#x', ENDPOINT],
    ['ws://127.0.0.1:9119/api/ws', 'ws://127.0.0.1:9119/api/ws']
  ])('of %s is %s', (url, endpoint) => {
    expect(socketEndpoint(url)).toBe(endpoint)
  })

  it.each(['https://host.example/api/ws', 'wss://user:pw@host.example/api/ws', 'not a url', ''])(
    'is undefined for %s', url => { expect(socketEndpoint(url)).toBeUndefined() }
  )
})

describe('upgradeHeaders', () => {
  it('adds the headers to the upgrade of exactly the registered endpoint, its query aside', async () => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, { 'CF-Access-Client-Id': 'id', 'CF-Access-Client-Secret': 'secret' })
    expect(upgradeHeaders(registry, upgrade(`${ENDPOINT}?profile=work`), isApp)).toEqual({
      ...BASE, 'CF-Access-Client-Id': 'id', 'CF-Access-Client-Secret': 'secret'
    })
  })

  it.each([
    ['a sibling path', 'wss://host.example/team/api/ws-other'],
    ['a path below it', 'wss://host.example/team/api/ws/more'],
    ['a parent path', 'wss://host.example/team/api'],
    ['another host', 'wss://other.example/team/api/ws'],
    ['a host that merely starts the same', 'wss://host.example.evil.test/team/api/ws'],
    ['another port', 'wss://host.example:8443/team/api/ws'],
    ['another scheme', 'ws://host.example/team/api/ws'],
    ['plain HTTP', 'https://host.example/team/api/ws']
  ])('adds nothing to %s, and keeps the registration', async (_name, url) => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, { 'X-Secret': 'secret' })
    expect(upgradeHeaders(registry, upgrade(url), isApp)).toEqual(BASE)
    expect(registry.take(ENDPOINT)).toEqual({ 'X-Secret': 'secret' })
  })

  it.each<[string, Partial<UpgradeDetails>]>([
    ['another window or page', { webContentsId: 99 }],
    ['no window', { webContentsId: undefined }],
    ['a request that is not a WebSocket', { resourceType: 'xhr' }],
    ['a sandboxed preview frame, whose origin is opaque', { initiatorOrigin: 'null' }],
    ['a request with no initiator origin', { initiatorOrigin: undefined }]
  ])('adds nothing for %s, and keeps the registration', async (_name, overrides) => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, { 'X-Secret': 'secret' })
    expect(upgradeHeaders(registry, upgrade(ENDPOINT, overrides), isApp)).toEqual(BASE)
    expect(registry.take(ENDPOINT)).toEqual({ 'X-Secret': 'secret' })
  })

  it('uses a registration once', async () => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, { 'X-Secret': 'secret' })
    expect(upgradeHeaders(registry, upgrade(ENDPOINT), isApp)).toHaveProperty('X-Secret')
    expect(upgradeHeaders(registry, upgrade(ENDPOINT), isApp)).toEqual(BASE)
  })

  it('replaces a request header of the same name, whatever its case', async () => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, { 'user-agent': 'Custom' })
    expect(upgradeHeaders(registry, upgrade(ENDPOINT), isApp)).toEqual({ Upgrade: 'websocket', 'user-agent': 'Custom' })
  })

  it('drops a registration nobody dialled after its time to live', async () => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, { 'X-Secret': 'secret' })
    vi.advanceTimersByTime(SOCKET_HEADERS_TTL_MS)
    expect(upgradeHeaders(registry, upgrade(ENDPOINT), isApp)).toEqual(BASE)
  })
})

describe('SocketHeaderRegistry.register', () => {
  it.each(['https://host.example/api/ws', `${ENDPOINT}?profile=a`, 'wss://host.example/api/ws#x', 'nope'])(
    'refuses %s, which is not a socket endpoint', async prefix => {
      await expect(new SocketHeaderRegistry().register(prefix, {})).rejects.toThrow()
    }
  )

  it('keeps its own copy of the headers', async () => {
    const registry = new SocketHeaderRegistry()
    const headers: Record<string, string> = { 'X-Secret': 'secret' }
    await registry.register(ENDPOINT, headers)
    headers['X-Secret'] = 'changed'
    expect(registry.take(ENDPOINT)).toEqual({ 'X-Secret': 'secret' })
  })

  it('does not wait behind a registration with the same headers', async () => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, { 'X-A': '1', 'X-B': '2' })
    expect(await settled(registry.register(ENDPOINT, { 'x-b': '2', 'X-A': '1' }))).toBe(true)
    expect(await settled(registry.register('wss://other.example/api/ws', { 'X-C': '3' }))).toBe(true)
  })

  it('waits behind a registration with other headers until it is taken', async () => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, { 'X-Secret': 'one' })
    const second = registry.register(ENDPOINT, { 'X-Secret': 'two' })
    expect(await settled(second)).toBe(false)
    expect(registry.take(ENDPOINT)).toEqual({ 'X-Secret': 'one' })
    expect(await settled(second)).toBe(true)
    expect(registry.take(ENDPOINT)).toEqual({ 'X-Secret': 'two' })
  })

  it('waits behind a registration with other headers until it expires', async () => {
    const registry = new SocketHeaderRegistry()
    await registry.register(ENDPOINT, {})
    const second = registry.register(ENDPOINT, { 'X-Secret': 'two' })
    await vi.advanceTimersByTimeAsync(SOCKET_HEADERS_TTL_MS - 1)
    expect(await settled(second)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled(second)).toBe(true)
    expect(registry.take(ENDPOINT)).toEqual({ 'X-Secret': 'two' })
  })
})

describe('hosts that share a base URL, dialling at once', () => {
  const host = (id: string, headerValue: string, profile?: string): HostConfig => ({
    id, baseUrl: 'https://host.example/team', allowCleartext: false,
    customHeaders: [{ name: 'CF-Access-Client-Secret', value: new Secret(headerValue) }],
    ...(profile === undefined ? {} : { profile })
  })

  function session(config: HostConfig, registry: SocketHeaderRegistry): HostSession {
    return new HostSession(config, {
      transport: new FakeTransport(), secretStore: new MemorySecretStore(),
      registerSocketHeaders: (prefix, headers) => registry.register(prefix, headers)
    })
  }

  /** The renderer's side of one dial: socketPrep, then the upgrade to its URL. */
  async function dial(registry: SocketHeaderRegistry, prepared: Promise<{ url: string }>) {
    const { url } = await prepared
    return upgradeHeaders(registry, upgrade(url), isApp)['CF-Access-Client-Secret']
  }

  it.each([
    ['different profiles', host('a', 'secret-a', 'work'), host('b', 'secret-b', 'home')],
    ['different credentials and no profile', host('a', 'secret-a'), host('b', 'secret-b')],
    ['one with a profile, one without', host('a', 'secret-a', 'work'), host('b', 'secret-b')]
  ])('each gets its own headers: %s', async (_name, configA, configB) => {
    const registry = new SocketHeaderRegistry()
    const a = session(configA, registry)
    const b = session(configB, registry)
    // Both prepare before either dials: b's registration waits until a's upgrade has taken a's.
    const prepA = a.socketPrep()
    const prepB = b.socketPrep()
    expect(await settled(prepB)).toBe(false)
    expect(await dial(registry, prepA)).toBe('secret-a')
    expect(await dial(registry, prepB)).toBe('secret-b')
  })

  it('serves either order of dials, and repeated dials of one host', async () => {
    const registry = new SocketHeaderRegistry()
    const a = session(host('a', 'secret-a', 'work'), registry)
    const b = session(host('b', 'secret-b', 'home'), registry)
    expect(await dial(registry, b.socketPrep())).toBe('secret-b')
    const firstA = a.socketPrep()
    const secondA = a.socketPrep()
    expect(await settled(secondA)).toBe(true)
    expect(await dial(registry, firstA)).toBe('secret-a')
    expect(await dial(registry, secondA)).toBe('secret-a')
    expect(await dial(registry, b.socketPrep())).toBe('secret-b')
  })

  it('gives a host without custom headers none of another host’s', async () => {
    const registry = new SocketHeaderRegistry()
    const plain = session({ id: 'p', baseUrl: 'https://host.example/team', allowCleartext: false, customHeaders: [] }, registry)
    const withHeaders = session(host('a', 'secret-a'), registry)
    const prepPlain = plain.socketPrep()
    const prepA = withHeaders.socketPrep()
    expect(await dial(registry, prepPlain)).toBeUndefined()
    expect(await dial(registry, prepA)).toBe('secret-a')
  })
})
