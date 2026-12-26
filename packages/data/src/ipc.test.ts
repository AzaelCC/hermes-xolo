import { describe, expect, it, vi } from 'vitest'
import {
  HermesError, type AuthState, type HostId, type HostSessionAdapters, type StoredTranscriptRow
} from '@xolo/hermes-client/host'
import { FakeTransport, jsonResponse, MemorySecretStore } from '@xolo/hermes-client/testing'
import { createAppApi, type AppApi } from './app-api'
import { draftKey } from './drafts'
import { DataError } from './errors'
import type { HostDraft } from './hosts'
import {
  createAppApiProxy, serveAppApi,
  type AppApiBridge, type AppApiHandler, type AppApiMethod
} from './ipc'
import { MAX_DRAFT_CHARS, type InstallDocument, type SessionListDocument } from './model'
import {
  MAX_OFFLINE_COPY_BYTES, MAX_OFFLINE_ROWS, MemoryOfflineTranscriptBackend, type OfflineTranscript
} from './offline'
import { headerSecretKey, IndexedSecretStore, SECRET_HOST_INDEX, authSecretKey } from './secrets'
import { countingRandom, createTestAppApi, MemoryDocumentStore } from './testing'

const HEADER_VALUE = 'ipc-header-value-only-in-main-5d1e'
const TOKEN = 'ipc-session-token-only-in-main-a04b'
const ME = jsonResponse(200, { user_id: 'u1', provider: 'token', display_name: 'Ada' })
const install: InstallDocument = { schema: 1, installId: 'test-install', createdAt: 1 }
const LIST: SessionListDocument = {
  schema: 2, fetchedAt: 5, archived: [],
  sessions: [{ sessionId: 's-1', title: 'Chat', lastActiveAt: 4, messageCount: 1, archived: false }]
}
const offlineRow = (role: string, text: string): StoredTranscriptRow => ({ role, row_kind: 'message', text })
const offlineCopy = (hostId: HostId, overrides: Partial<OfflineTranscript> = {}): OfflineTranscript => ({
  schema: 1,
  hostId,
  sessionId: 's-1',
  title: 'Saved chat',
  savedAt: 10,
  openedAt: 10,
  complete: true,
  firstOrdinal: 0,
  rows: [offlineRow('user', 'Hello')],
  ...overrides
})

const draft = (overrides: Partial<HostDraft> = {}): HostDraft => ({
  baseUrl: 'https://hermes.example', allowCleartext: false, profile: 'work',
  headers: [{ name: 'CF-Access-Client-Secret', value: HEADER_VALUE }], ...overrides
})

/** Main's AppApi as desktop builds it: socket headers are registered, never returned. */
function mainApi(
  transport = new FakeTransport(),
  signInAdapters: Pick<HostSessionAdapters, 'receiver' | 'browser'> = {},
  stores: { documents: MemoryDocumentStore; store: MemorySecretStore } = {
    documents: new MemoryDocumentStore(), store: new MemorySecretStore()
  }
) {
  const { documents, store } = stores
  const secrets = new IndexedSecretStore({ store, documents, createInstall: () => install })
  const registered: Array<[string, Record<string, string>]> = []
  const api = createAppApi({
    documents, secrets, secretsPersist: false, now: () => 1_000,
    offline: new MemoryOfflineTranscriptBackend(),
    adapters: { ...signInAdapters, transport, random: countingRandom(), registerSocketHeaders: (url, headers) => { registered.push([url, headers]) } }
  })
  return { api, transport, store, documents, registered }
}

/** Main and renderer joined by an in-memory channel that clones as Electron's IPC does. */
function wire(api: AppApi) {
  let handler: AppApiHandler = async () => { throw new Error('No handler registered') }
  const crossed: unknown[] = []
  const changeListeners = new Set<() => void>()
  const authListeners = new Set<(hostId: unknown, state: unknown) => void>()
  const stop = serveAppApi(registered => { handler = registered }, api, {
    change: () => { for (const listener of changeListeners) listener() },
    authState: (hostId, state) => {
      const cloned = structuredClone([hostId, state] as const)
      crossed.push(cloned)
      for (const listener of authListeners) listener(...cloned)
    }
  })
  const bridge = {
    invoke: vi.fn(async (method: AppApiMethod, args: unknown[]) => {
      const call = structuredClone({ method, args })
      const reply: unknown = await handler(call.method, call.args)
      expect(reply).not.toBeInstanceOf(Error)
      const cloned: unknown = structuredClone(reply)
      expect(cloned).toEqual(reply)
      crossed.push(cloned)
      return cloned
    }),
    onChange: vi.fn((listener: () => void) => {
      changeListeners.add(listener)
      return () => { changeListeners.delete(listener) }
    }),
    onAuthState: vi.fn((listener: (hostId: unknown, state: unknown) => void) => {
      authListeners.add(listener)
      return () => { authListeners.delete(listener) }
    })
  } satisfies AppApiBridge
  return {
    proxy: createAppApiProxy(bridge), bridge, crossed, stop, changeListeners, authListeners,
    raw: (method: unknown, args: unknown) => handler(method, args)
  }
}

function expectNoSecrets(value: unknown) {
  // What crosses is plain data, so its JSON is all of it.
  const printed = JSON.stringify(value)
  for (const secret of [HEADER_VALUE, TOKEN]) expect(printed).not.toContain(secret)
}

async function kindOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(DataError)
  return (error as DataError).kind
}

describe('AppApi over IPC', () => {
  it('cancels a pending browser sign-in through AppApi and releases the host for token sign-in', async () => {
    let browserOpened = () => {}
    const opened = new Promise<void>(resolve => { browserOpened = resolve })
    const receiver = {
      start: vi.fn(async () => 42317),
      next: () => new Promise<string>(() => {}),
      stop: vi.fn()
    }
    const { api, transport } = mainApi(new FakeTransport(ME), {
      receiver, browser: { open: () => browserOpened(), close: vi.fn() }
    })
    const { proxy } = wire(api)
    const id = await proxy.hosts.add(draft())
    const host = proxy.host(id)
    const signIn = host.signInWithBrowser().catch((error: unknown) => error)
    await opened

    await host.cancelSignIn()

    const aborted = await signIn
    expect(aborted).toBeInstanceOf(HermesError)
    expect(aborted).toMatchObject({ detail: { kind: 'signInAborted' } })
    expect(receiver.stop).toHaveBeenCalledOnce()
    expect(transport.requests).toHaveLength(0)
    expect(await host.signInWithToken(TOKEN)).toMatchObject({ userId: 'u1' })
  })

  it('returns no secret from any method, event or error', async () => {
    const main = mainApi(new FakeTransport(ME, jsonResponse(200, { ticket: 'one-use-ticket', ttl_seconds: 30 })))
    const { proxy, crossed } = wire(main.api)
    const states: Array<[HostId, AuthState]> = []
    proxy.onAuthState((hostId, state) => states.push([hostId, state]))

    const id = await proxy.hosts.add(draft())
    const other = await proxy.hosts.add(draft({ baseUrl: 'https://other.example' }))
    const host = proxy.host(id)
    await host.signInWithToken(TOKEN)
    expect(await host.authState()).toMatchObject({ kind: 'signedIn' })
    expect(await host.mintTicket()).toMatchObject({ kind: 'ticket', ticket: 'one-use-ticket' })
    expect(await host.socketPrep()).toEqual({ url: 'wss://hermes.example/api/ws?profile=work', headers: {} })
    expect(main.registered).toEqual([['wss://hermes.example/api/ws', { 'CF-Access-Client-Secret': HEADER_VALUE }]])

    const list = await proxy.hosts.list()
    expect(list.map(summary => summary.headerNames)).toEqual([['CF-Access-Client-Secret'], ['CF-Access-Client-Secret']])
    await proxy.hosts.markUsed(id)
    await proxy.sessions.store(id, LIST)
    expect(await proxy.sessions.cached(id)).toEqual(LIST)
    expect(await proxy.secretsPersist()).toBe(false)
    await proxy.hosts.update(other, draft({ baseUrl: 'https://third.example' }))
    expect(await kindOf(proxy.hosts.add(draft({ headers: [{ name: 'Bad Name', value: HEADER_VALUE }] }))))
      .toBe('invalidHeader')
    await proxy.hosts.remove(other)
    await host.signOut()
    await proxy.reset()
    expect(await proxy.hosts.list()).toEqual([])

    expect(states[0]).toEqual([id, { kind: 'signedIn', identity: { userId: 'u1', provider: 'token', displayName: 'Ada' } }])
    // The URL change, the removal, the sign-out and the reset each report signedOut.
    expect(states.slice(1).map(([, state]) => state.kind)).toEqual(states.slice(1).map(() => 'signedOut'))
    expect(crossed.length).toBeGreaterThan(15)
    expectNoSecrets(crossed)
    expectNoSecrets(states)
  })

  it('serves each host’s HostApi through the same channel', async () => {
    const { proxy, raw } = wire(mainApi(new FakeTransport(jsonResponse(200, { version: '2.0' }))).api)
    const id = await proxy.hosts.add(draft())
    expect(await proxy.host(id).status()).toEqual({ version: '2.0' })
    // A malformed host call is refused in HostApi's own reply shape.
    expect(await raw('host', [id, 'status'])).toEqual({ ok: false, error: { kind: 'malformed', detail: 'Invalid HostApi call' } })
    expect(await raw('host', [id, 'onAuthState', []])).toMatchObject({ ok: false, error: { kind: 'malformed' } })
    expect(await kindOf(proxy.host('missing').status())).toBe('unknownHost')
  })

  it('carries a DataError’s kind from a host whose session cannot be built', async () => {
    const main = mainApi()
    const { proxy, crossed } = wire(main.api)
    const id = await proxy.hosts.add(draft())
    // Linux without a keyring loses header values when the app quits (design 0002 §4.2).
    main.store.values.delete(headerSecretKey(id, 0))
    expect(await kindOf(proxy.host(id).status())).toBe('missingSecret')
    expect(await kindOf(proxy.host('removed-host').status())).toBe('unknownHost')
    expect(crossed.slice(-2)).toEqual([
      { ok: false, error: { kind: 'missingSecret', origin: 'data' } },
      { ok: false, error: { kind: 'unknownHost', origin: 'data' } }
    ])
    expectNoSecrets(crossed)
  })

  it('recovers a header value lost with the app quit, keeping the id and the session cache', async () => {
    const documents = new MemoryDocumentStore()
    const main = mainApi(undefined, {}, { documents, store: new MemorySecretStore() })
    const first = wire(main.api).proxy
    const id = await first.hosts.add(draft())
    await first.sessions.store(id, LIST)

    // The next launch without a keyring: main keeps its documents and starts with no secrets.
    const relaunched = mainApi(new FakeTransport(ME), {}, { documents, store: new MemorySecretStore() })
    const { proxy } = wire(relaunched.api)
    expect(await kindOf(proxy.host(id).status())).toBe('missingSecret')

    await proxy.hosts.update(id, draft({ headers: [{ name: 'CF-Access-Client-Secret', value: 'entered-again' }] }))

    expect(await proxy.host(id).signInWithToken(TOKEN)).toMatchObject({ userId: 'u1' })
    expect((await proxy.hosts.list()).map(host => host.id)).toEqual([id])
    expect(await proxy.sessions.cached(id)).toEqual(LIST)
  })

  it('still carries a HostApi failure as its HermesErrorDetail', async () => {
    const main = mainApi(new FakeTransport(jsonResponse(503, { error: 'unavailable' })))
    const { proxy, crossed } = wire(main.api)
    const id = await proxy.hosts.add(draft())
    const error = await proxy.host(id).status().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(HermesError)
    expect(error).toMatchObject({ detail: { kind: 'server', status: 503 } })
    expect(crossed.at(-1)).toEqual({ ok: false, error: { kind: 'server', status: 503 } })
  })

  it('keeps a HermesError cleartextRefused apart from the DataError of the same name', async () => {
    const api = mainApi().api
    const host = api.host('h')
    vi.spyOn(host, 'status').mockRejectedValue(new HermesError({ kind: 'cleartextRefused' }))
    vi.spyOn(api, 'host').mockReturnValue(host)
    const { proxy } = wire(api)
    const error = await proxy.host('h').status().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(HermesError)
    expect(error).toMatchObject({ detail: { kind: 'cleartextRefused' } })
  })

  it('still carries any other host failure as unreachable, without its message', async () => {
    const api = mainApi().api
    const host = api.host('h')
    vi.spyOn(host, 'status').mockRejectedValue(new Error(`disk said ${HEADER_VALUE}`))
    vi.spyOn(api, 'host').mockReturnValue(host)
    const { proxy, crossed } = wire(api)
    const error = await proxy.host('h').status().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(HermesError)
    expect(error).toMatchObject({ detail: { kind: 'unreachable', cause: 'Host API call failed' } })
    expect(crossed.at(-1)).toEqual({ ok: false, error: { kind: 'unreachable', cause: 'Host API call failed' } })
    expectNoSecrets(crossed)
  })

  it('carries a DataError’s kind, and only its kind', async () => {
    const { proxy, crossed } = wire(mainApi().api)
    expect(await kindOf(proxy.hosts.add(draft({ baseUrl: 'ftp://hermes.example' })))).toBe('invalidUrl')
    expect(await kindOf(proxy.hosts.remove('missing-host'))).toBe('unknownHost')
    expect(crossed.at(-1)).toEqual({ ok: false, error: { kind: 'unknownHost' } })
  })

  it('stores drafts through the bridge and carries tooLarge both ways', async () => {
    const main = mainApi()
    const { proxy, raw, crossed } = wire(main.api)
    const id = await proxy.hosts.add(draft())

    expect(await proxy.drafts.get(id, 's-1')).toBeUndefined()
    await proxy.drafts.set(id, 's-1', 'hello')
    expect(await proxy.drafts.get(id, 's-1')).toBe('hello')
    await proxy.drafts.delete(id, 's-1')
    expect(await proxy.drafts.get(id, 's-1')).toBeUndefined()

    const error = await proxy.drafts.set(id, 's-1', 'x'.repeat(MAX_DRAFT_CHARS + 1))
      .catch((caught: unknown) => caught)
    expect(error).toEqual(new DataError('tooLarge'))
    expect((error as DataError).message).toBe('This draft is too long to keep on the device.')
    expect(crossed.at(-1)).toEqual({ ok: false, error: { kind: 'tooLarge' } })
    expect(await proxy.drafts.get(id, 's-1')).toBeUndefined()
    expect(await raw('drafts.set', [id, 's-1', 'x'.repeat(MAX_DRAFT_CHARS + 1)]))
      .toEqual({ ok: false, error: { kind: 'tooLarge' } })
  })

  it('refuses malformed draft calls before they reach the store', async () => {
    const main = mainApi()
    const id = await main.api.hosts.add(draft())
    const set = vi.spyOn(main.api.drafts, 'set')
    const { raw, proxy } = wire(main.api)

    for (const args of [
      [id, '', 'text'],
      [id, 's'.repeat(257), 'text'],
      [id, 7, 'text'],
      [id, 's-1', 7],
      [7, 's-1', 'text']
    ]) {
      expect(await raw('drafts.set', args)).toEqual({ ok: false, error: { kind: 'ipc' } })
    }
    expect(await raw('drafts.get', [id])).toEqual({ ok: false, error: { kind: 'ipc' } })
    expect(await raw('drafts.delete', [id, ''])).toEqual({ ok: false, error: { kind: 'ipc' } })
    expect(set).not.toHaveBeenCalled()

    expect(await kindOf(proxy.drafts.get('missing-host', 's-1'))).toBe('unknownHost')
    main.documents.values.set(draftKey(id), '{')
    expect(await proxy.drafts.get(id, 's-1')).toBeUndefined()
    expect(await kindOf(proxy.drafts.set(id, 's-1', 'text'))).toBe('unreadable')
  })

  it('reports any other failure in main as storage, without its message', async () => {
    const api = mainApi().api
    vi.spyOn(api.hosts, 'list').mockRejectedValue(new Error(`disk said ${HEADER_VALUE}`))
    const { proxy, crossed } = wire(api)
    expect(await kindOf(proxy.hosts.list())).toBe('storage')
    expectNoSecrets(crossed)
  })

  it.each<[string, unknown, unknown]>([
    ['an unknown method', 'hosts.config', ['id']],
    ['a prototype key', 'constructor', []],
    ['the event methods', 'hosts.onChange', []],
    ['arguments that are not an array', 'hosts.list', { length: 0 }],
    ['too many arguments', 'hosts.list', [1]],
    ['a host id that is not a string', 'hosts.remove', [{ id: 'x' }]],
    ['a draft that is not a record', 'hosts.add', ['https://hermes.example']],
    ['a draft without allowCleartext', 'hosts.add', [{ baseUrl: 'https://hermes.example', headers: [] }]],
    ['a header that is not a record', 'hosts.add', [{ ...draft(), headers: ['X-A: 1'] }]],
    ['a header value that is not a string', 'hosts.add', [{ ...draft(), headers: [{ name: 'X-A', value: 1 }] }]]
  ])('refuses %s', async (_name, method, args) => {
    const api = mainApi().api
    const add = vi.spyOn(api.hosts, 'add')
    const { raw } = wire(api)
    expect(await raw(method, args)).toEqual({ ok: false, error: { kind: 'ipc' } })
    expect(add).not.toHaveBeenCalled()
  })

  it('refuses a session list that is not a valid document', async () => {
    const { proxy } = wire(mainApi().api)
    const id = await proxy.hosts.add(draft())
    const invalid = { ...LIST, sessions: [{ sessionId: 1 }] } as unknown as SessionListDocument
    expect(await kindOf(proxy.sessions.store(id, invalid))).toBe('invalidDocument')
  })

  it('passes main only HostDraft’s own fields', async () => {
    const api = mainApi().api
    const add = vi.spyOn(api.hosts, 'add')
    const { raw } = wire(api)
    await raw('hosts.add', [{ ...draft(), extra: 'dropped', headers: [{ name: 'X-A', value: 'v', more: 1 }] }])
    expect(add).toHaveBeenCalledWith({
      baseUrl: 'https://hermes.example', allowCleartext: false, profile: 'work', headers: [{ name: 'X-A', value: 'v' }]
    })
  })

  describe('offline transcripts', () => {
    it('carries put, get, list, touch and delete through the bridge', async () => {
      const { proxy } = wire(mainApi().api)
      const id = await proxy.hosts.add(draft())
      const saved = offlineCopy(id)

      await proxy.offline.put(saved)
      expect(await proxy.offline.get(id, saved.sessionId)).toEqual(saved)
      expect(await proxy.offline.list(id)).toEqual([{ sessionId: saved.sessionId, savedAt: saved.savedAt }])

      await proxy.offline.touch(id, saved.sessionId, 500)
      expect(await proxy.offline.get(id, saved.sessionId)).toMatchObject({ openedAt: 500 })

      await proxy.offline.delete(id, saved.sessionId)
      expect(await proxy.offline.get(id, saved.sessionId)).toBeUndefined()
      expect(await proxy.offline.list(id)).toEqual([])
    })

    it('refuses an unknown host for every offline call', async () => {
      const { proxy } = wire(mainApi().api)
      expect(await kindOf(proxy.offline.get('missing', 's-1'))).toBe('unknownHost')
      expect(await kindOf(proxy.offline.put(offlineCopy('missing')))).toBe('unknownHost')
      expect(await kindOf(proxy.offline.touch('missing', 's-1', 1))).toBe('unknownHost')
      expect(await kindOf(proxy.offline.list('missing'))).toBe('unknownHost')
      expect(await kindOf(proxy.offline.delete('missing', 's-1'))).toBe('unknownHost')
    })

    it.each([
      ['empty', ''],
      ['over 256 characters', 'x'.repeat(257)]
    ])('refuses a session id that is %s', async (_name, sessionId) => {
      const { proxy, raw } = wire(mainApi().api)
      const id = await proxy.hosts.add(draft())
      expect(await kindOf(proxy.offline.get(id, sessionId))).toBe('ipc')
      expect(await kindOf(proxy.offline.put(offlineCopy(id, { sessionId })))).toBe('invalidDocument')
      expect(await raw('offline.put', [offlineCopy(id, { sessionId })]))
        .toEqual({ ok: false, error: { kind: 'ipc' } })
      expect(await kindOf(proxy.offline.touch(id, sessionId, 1))).toBe('ipc')
      expect(await kindOf(proxy.offline.delete(id, sessionId))).toBe('ipc')
      // 256 characters is the allowed maximum.
      await expect(proxy.offline.get(id, 'x'.repeat(256))).resolves.toBeUndefined()
    })

    it('refuses an invalid or oversized copy before main stores it', async () => {
      const api = mainApi().api
      const put = vi.spyOn(api.offline, 'put')
      const { proxy, raw } = wire(api)
      const id = await proxy.hosts.add(draft())

      const tooManyRows = offlineCopy(id, {
        rows: Array.from({ length: MAX_OFFLINE_ROWS + 1 }, (_, index) => offlineRow('user', `${index}`))
      })
      const tooLarge = offlineCopy(id, {
        rows: [offlineRow('user', 'x'.repeat(MAX_OFFLINE_COPY_BYTES))]
      })
      expect(await raw('offline.put', [tooManyRows]))
        .toEqual({ ok: false, error: { kind: 'invalidDocument' } })
      expect(await raw('offline.put', [tooLarge]))
        .toEqual({ ok: false, error: { kind: 'invalidDocument' } })
      expect(await raw('offline.put', [{ ...offlineCopy(id), rows: ['not an object'] }]))
        .toEqual({ ok: false, error: { kind: 'invalidDocument' } })
      expect(await raw('offline.put', [{ ...offlineCopy(id), title: 7 }]))
        .toEqual({ ok: false, error: { kind: 'invalidDocument' } })
      expect(await raw('offline.touch', [id, 's-1', -1]))
        .toEqual({ ok: false, error: { kind: 'ipc' } })
      expect(await raw('offline.get', [id]))
        .toEqual({ ok: false, error: { kind: 'ipc' } })
      expect(put).not.toHaveBeenCalled()
    })

    it('cuts an over-limit copy through the proxy just as mobile does', async () => {
      const { proxy } = wire(mainApi().api)
      const id = await proxy.hosts.add(draft())
      const tooManyRows = offlineCopy(id, {
        firstOrdinal: 5,
        rows: Array.from({ length: MAX_OFFLINE_ROWS + 1 }, (_, index) =>
          offlineRow(index % 2 === 0 ? 'user' : 'assistant', `${index}`))
      })
      await proxy.offline.put(tooManyRows)

      const saved = await proxy.offline.get(id, tooManyRows.sessionId)
      expect(saved?.complete).toBe(false)
      expect(saved?.rows).toHaveLength(MAX_OFFLINE_ROWS - 1)
      expect(saved?.rows[0]?.role).toBe('user')
      expect(saved?.firstOrdinal).toBe(6)

      const tooLarge = offlineCopy(id, {
        sessionId: 'big',
        rows: [offlineRow('user', 'x'.repeat(MAX_OFFLINE_COPY_BYTES))]
      })
      await proxy.offline.put(tooLarge)
      const fitted = await proxy.offline.get(id, 'big')
      expect(fitted?.complete).toBe(false)
      expect(fitted?.rows).toEqual([])
    })
  })

  describe('the install document', () => {
    it.each(['unreadable', 'newer'] as const)(
      'refuses host calls through the proxy while it is %s, and reset recovers',
      async state => {
        const fixture = createTestAppApi({ install: state })
        const { proxy } = wire(fixture.api)
        const bytes = fixture.documents.values.get('install')

        expect(await kindOf(proxy.hosts.list())).toBe(state)
        expect(await kindOf(proxy.hosts.add(draft()))).toBe(state)
        expect(await kindOf(proxy.hosts.markUsed('h'))).toBe(state)
        expect(await kindOf(proxy.host('h').status())).toBe(state)
        expect(fixture.documents.values.get('install')).toBe(bytes)

        await proxy.reset()

        expect(await proxy.hosts.list()).toEqual([])
        const id = await proxy.hosts.add(draft())
        expect((await proxy.hosts.list()).map(host => host.id)).toEqual([id])
        expect(fixture.documents.values.has('install')).toBe(true)
      }
    )

    it('runs the reinstall cleanup before hosts.list answers when install is absent', async () => {
      const store = new MemorySecretStore()
      store.values.set(SECRET_HOST_INDEX, JSON.stringify(['old-host']))
      store.values.set(authSecretKey('old-host'), TOKEN)
      const fixture = createTestAppApi({ install: 'absent', store })
      const { proxy } = wire(fixture.api)

      expect(await proxy.hosts.list()).toEqual([])

      expect(store.values.size).toBe(0)
      expect(fixture.documents.values.has('install')).toBe(true)
    })

    it('leaves an ok install alone', async () => {
      const fixture = createTestAppApi({ install: 'ok' })
      const { proxy } = wire(fixture.api)
      const bytes = fixture.documents.values.get('install')

      const id = await proxy.hosts.add(draft())

      expect(await proxy.hosts.list()).toMatchObject([{ id }])
      expect(fixture.documents.values.get('install')).toBe(bytes)
    })
  })
})

describe('createAppApiProxy', () => {
  function bridgeReplying(reply: () => Promise<unknown>): AppApiBridge {
    return { invoke: reply, onChange: () => () => {}, onAuthState: () => () => {} }
  }

  it('turns a failed channel into an ipc error, without Electron’s message', async () => {
    const proxy = createAppApiProxy(bridgeReplying(async () => { throw new Error(`Error invoking remote method ${TOKEN}`) }))
    const error = await proxy.hosts.list().catch((caught: unknown) => caught)
    expect(error).toEqual(new DataError('ipc'))
    expectNoSecrets(error)
  })

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['an Error', new Error('boom')],
    ['an unknown error kind', { ok: false, error: { kind: 'boom' } }],
    ['a prototype key as error kind', { ok: false, error: { kind: 'toString' } }],
    ['a reply without ok', { value: [] }]
  ])('refuses a reply that is %s', async (_name, reply) => {
    const proxy = createAppApiProxy(bridgeReplying(async () => reply))
    expect(await kindOf(proxy.hosts.list())).toBe('ipc')
  })

  it('refuses a data-tagged host failure with an unknown kind', async () => {
    const proxy = createAppApiProxy(bridgeReplying(async () => ({ ok: false, error: { kind: 'boom', origin: 'data' } })))
    const error = await proxy.host('h').status().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(HermesError)
    expect(error).toMatchObject({ detail: { kind: 'malformed', detail: 'Invalid HostApi IPC reply' } })
  })

  it('accepts a void reply whose value the channel dropped', async () => {
    const proxy = createAppApiProxy(bridgeReplying(async () => ({ ok: true })))
    await expect(proxy.hosts.markUsed('id')).resolves.toBeUndefined()
  })
})

describe('events', () => {
  it('tells the renderer of host changes and auth changes', async () => {
    const main = mainApi(new FakeTransport(ME))
    const { proxy } = wire(main.api)
    const changes = vi.fn()
    const states = vi.fn()
    proxy.hosts.onChange(changes)
    proxy.onAuthState(states)
    const id = await proxy.hosts.add(draft())
    expect(changes).toHaveBeenCalledOnce()
    await proxy.host(id).signInWithToken(TOKEN)
    expect(states).toHaveBeenCalledWith(id, { kind: 'signedIn', identity: { userId: 'u1', provider: 'token', displayName: 'Ada' } })
  })

  it('holds one bridge listener per event however many handlers subscribe', () => {
    const { proxy, bridge, changeListeners } = wire(mainApi().api)
    const one = vi.fn()
    const two = vi.fn()
    const stopOne = proxy.hosts.onChange(one)
    const stopTwo = proxy.hosts.onChange(two)
    expect(bridge.onChange).toHaveBeenCalledOnce()
    for (const listener of changeListeners) listener()
    expect([one.mock.calls.length, two.mock.calls.length]).toEqual([1, 1])
    stopOne()
    expect(changeListeners.size).toBe(1)
    stopTwo()
    expect(changeListeners.size).toBe(0)
    proxy.hosts.onChange(one)
    expect(bridge.onChange).toHaveBeenCalledTimes(2)
  })

  it('keeps telling the other handlers when one throws', () => {
    const { proxy, changeListeners } = wire(mainApi().api)
    const after = vi.fn()
    proxy.hosts.onChange(() => { throw new Error('one bad observer') })
    proxy.hosts.onChange(after)
    for (const listener of changeListeners) listener()
    expect(after).toHaveBeenCalledOnce()
  })

  it.each<[string, unknown, unknown]>([
    ['a host id that is not a string', 7, { kind: 'signedOut' }],
    ['an unknown state', 'h', { kind: 'refreshing' }],
    ['an identity without a user id', 'h', { kind: 'signedIn', identity: { provider: 'p' } }]
  ])('drops an auth event with %s', (_name, hostId, state) => {
    const { proxy, authListeners } = wire(mainApi().api)
    const states = vi.fn()
    proxy.onAuthState(states)
    for (const listener of authListeners) listener(hostId, state)
    expect(states).not.toHaveBeenCalled()
  })

  it('forwards only AuthState’s own fields', () => {
    const api = mainApi().api
    let emit: (hostId: HostId, state: AuthState) => void = () => {}
    vi.spyOn(api, 'onAuthState').mockImplementation(handler => { emit = handler; return () => {} })
    const sent = vi.fn()
    serveAppApi(() => {}, api, { change: () => {}, authState: sent })
    const leaky = { kind: 'signedIn', identity: { userId: 'u', provider: 'p', token: TOKEN }, extra: TOKEN }
    emit('h', leaky as unknown as AuthState)
    expect(sent).toHaveBeenCalledWith('h', { kind: 'signedIn', identity: { userId: 'u', provider: 'p' } })
  })

  it('stops forwarding once main stops serving', async () => {
    const { proxy, stop } = wire(mainApi().api)
    const changes = vi.fn()
    proxy.hosts.onChange(changes)
    stop()
    await proxy.hosts.add(draft())
    expect(changes).not.toHaveBeenCalled()
  })
})
