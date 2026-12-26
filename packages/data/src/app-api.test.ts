import { describe, expect, it, vi } from 'vitest'
import type { AuthState, HostId } from '@xolo/hermes-client/host'
import { FakeTransport, jsonResponse, MemorySecretStore } from '@xolo/hermes-client/testing'
import { DataError } from './errors'
import type { HostDraft } from './hosts'
import { authSecretKey, draftKey, headerSecretKey, MAX_HEADERS, SECRET_HOST_INDEX } from './index'
import {
  MemoryOfflineTranscriptBackend, type OfflineTranscript, type OfflineTranscriptBackend
} from './offline'
import { createTestAppApi, MemoryDocumentStore } from './testing'

const HEADER_VALUE = 'known-header-value-7f3a'
const TOKEN = 'known-session-token-91c2'
const STATUS = jsonResponse(200, { version: '1.0.0' })
const ME = jsonResponse(200, { user_id: 'u1', provider: 'token', display_name: 'Ada' })

const draft = (overrides: Partial<HostDraft> = {}): HostDraft => ({
  baseUrl: 'https://hermes.example', allowCleartext: false,
  headers: [{ name: 'CF-Access-Client-Secret', value: HEADER_VALUE }], ...overrides
})

async function kindOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => undefined, (e: unknown) => e)
  expect(error).toBeInstanceOf(DataError)
  return (error as DataError).kind
}

describe('host(id)', () => {
  it('serves a HostSession built from the host configuration', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(STATUS) })
    const id = await fixture.api.hosts.add(draft({ baseUrl: 'https://hermes.example/prefix' }))
    expect(await fixture.api.host(id).status()).toEqual({ version: '1.0.0' })
    expect(fixture.transport.requests).toMatchObject([{
      url: 'https://hermes.example/prefix/api/status',
      headers: { 'CF-Access-Client-Secret': HEADER_VALUE }
    }])
  })

  it('after update, serves a session built from the new configuration', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(STATUS, STATUS) })
    const id = await fixture.api.hosts.add(draft())
    const host = fixture.api.host(id)
    await host.status()
    await fixture.api.hosts.update(id, draft({
      baseUrl: 'https://other.example', profile: 'work', headers: [{ name: 'X-New', value: 'new-value' }]
    }))
    await host.status()
    expect(fixture.transport.requests[1]).toMatchObject({
      url: 'https://other.example/api/status', headers: { 'X-New': 'new-value' }
    })
    expect(fixture.transport.requests[1]?.headers).not.toHaveProperty('CF-Access-Client-Secret')
    expect((await host.socketPrep()).url).toBe('wss://other.example/api/ws?profile=work')
  })

  it('rejects calls for a host it does not have', async () => {
    const { api } = createTestAppApi()
    expect(await kindOf(api.host('missing').status())).toBe('unknownHost')
  })

  it('reports a missing header value and recovers once the host is edited', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(STATUS) })
    const id = await fixture.api.hosts.add(draft())
    fixture.store.values.delete(headerSecretKey(id, 0))
    expect(await kindOf(fixture.api.host(id).status())).toBe('missingSecret')
    await fixture.api.hosts.update(id, draft())
    expect(await fixture.api.host(id).status()).toEqual({ version: '1.0.0' })
  })

  it('recovers a value lost with the app quit, keeping the id and the session cache', async () => {
    const documents = new MemoryDocumentStore()
    const before = createTestAppApi({ documents, store: new MemorySecretStore() })
    const id = await before.api.hosts.add(draft())
    const cached = {
      schema: 2 as const, fetchedAt: 5, archived: [],
      sessions: [{ sessionId: 's-1', title: 'Kept', lastActiveAt: 4, messageCount: 1, archived: false }]
    }
    await before.api.sessions.store(id, cached)

    // A restart on Linux without a keyring: documents stay, secrets do not (design 0002 §4.2).
    const after = createTestAppApi({
      documents, store: new MemorySecretStore(), secretsPersist: false, transport: new FakeTransport(ME)
    })
    expect(await after.api.secretsPersist()).toBe(false)
    expect(await kindOf(after.api.host(id).authState())).toBe('missingSecret')

    await after.api.hosts.update(id, draft({ headers: [{ name: 'CF-Access-Client-Secret', value: 'entered-again' }] }))

    expect(await after.api.host(id).signInWithToken(TOKEN)).toMatchObject({ userId: 'u1' })
    expect((await after.api.hosts.list()).map(host => host.id)).toEqual([id])
    expect(await after.api.sessions.cached(id)).toEqual(cached)
  })
})

describe('onAuthState', () => {
  it('reports every host’s changes with its id', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(ME) })
    const one = await fixture.api.hosts.add(draft())
    const two = await fixture.api.hosts.add(draft({ baseUrl: 'https://two.example' }))
    const seen: Array<[HostId, AuthState]> = []
    const stop = fixture.api.onAuthState((hostId, state) => seen.push([hostId, state]))
    await fixture.api.host(two).signInWithToken(TOKEN)
    await fixture.api.host(one).signOut()
    expect(seen).toEqual([
      [two, { kind: 'signedIn', identity: { userId: 'u1', provider: 'token', displayName: 'Ada' } }],
      [one, { kind: 'signedOut' }]
    ])
    stop()
    await fixture.api.host(two).signOut()
    expect(seen).toHaveLength(2)
  })

  it('signs the host out when its URL changes, so the token never reaches the new URL', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(ME, STATUS) })
    const id = await fixture.api.hosts.add(draft())
    await fixture.api.host(id).signInWithToken(TOKEN)
    const seen = vi.fn()
    fixture.api.onAuthState(seen)
    await fixture.api.hosts.update(id, draft({ baseUrl: 'https://other.example' }))
    expect(seen).toHaveBeenCalledWith(id, { kind: 'signedOut' })
    expect(fixture.store.values.has(authSecretKey(id))).toBe(false)
    expect(await fixture.api.host(id).authState()).toEqual({ kind: 'signedOut' })
    await expect(fixture.api.host(id).request('GET', '/api/sessions')).rejects.toMatchObject({
      detail: { kind: 'sessionExpired' }
    })
    // Only the sign-in's own /api/auth/me went out.
    expect(fixture.transport.requests).toHaveLength(1)
  })

  it('keeps the session when an edit leaves the URL alone', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(ME) })
    const id = await fixture.api.hosts.add(draft())
    await fixture.api.host(id).signInWithToken(TOKEN)
    await fixture.api.hosts.update(id, draft({ displayName: 'Renamed' }))
    expect(await fixture.api.host(id).authState()).toMatchObject({ kind: 'signedIn' })
  })

  it('aborts a sign-in begun while an update changes the URL', async () => {
    let answer: (() => void) | undefined
    const transport = new FakeTransport(() => new Promise(resolve => { answer = () => resolve(ME) }))
    const fixture = createTestAppApi({ transport })
    const id = await fixture.api.hosts.add(draft())
    // Hold the update inside its deletion of the stored session.
    let release: (() => void) | undefined
    const deleteKey = fixture.store.delete.bind(fixture.store)
    vi.spyOn(fixture.store, 'delete').mockImplementation(async key => {
      if (key === authSecretKey(id) && !release) await new Promise<void>(resolve => { release = resolve })
      await deleteKey(key)
    })
    const updated = fixture.api.hosts.update(id, draft({ baseUrl: 'https://other.example' }))
    await vi.waitFor(() => expect(release).toBeDefined())
    // Built from the old configuration while the update is under way.
    let settled = false
    const signIn = fixture.api.host(id).signInWithToken(TOKEN).catch(() => undefined)
      .finally(() => { settled = true })
    release?.()
    await vi.waitFor(() => expect(answer !== undefined || settled).toBe(true))
    await updated
    answer?.()
    await signIn
    expect(fixture.store.values.has(authSecretKey(id))).toBe(false)
    expect(await fixture.api.host(id).authState()).toEqual({ kind: 'signedOut' })
  })

  it('keeps a sign-in under way across an edit that keeps the URL', async () => {
    let answer: (() => void) | undefined
    const transport = new FakeTransport(() => new Promise(resolve => { answer = () => resolve(ME) }), STATUS)
    const fixture = createTestAppApi({ transport })
    const id = await fixture.api.hosts.add(draft())
    const seen = vi.fn()
    fixture.api.onAuthState(seen)
    const signIn = fixture.api.host(id).signInWithToken(TOKEN)
    await vi.waitFor(() => expect(answer).toBeDefined())
    await fixture.api.hosts.update(id, draft({ displayName: 'Renamed', headers: [{ name: 'X-New', value: 'new-value' }] }))
    answer?.()
    await signIn
    expect(seen).toHaveBeenCalledWith(id, expect.objectContaining({ kind: 'signedIn' }))
    expect(await fixture.api.host(id).authState()).toMatchObject({ kind: 'signedIn' })
    // Once idle, the session is rebuilt from the new configuration.
    await fixture.api.host(id).status()
    expect(transport.requests[1]).toMatchObject({ headers: { 'X-New': 'new-value' } })
  })

  it('aborts a sign-in that is under way when the host is removed', async () => {
    let answer: (() => void) | undefined
    const transport = new FakeTransport(() => new Promise(resolve => { answer = () => resolve(ME) }))
    const fixture = createTestAppApi({ transport })
    const id = await fixture.api.hosts.add(draft())
    const signIn = fixture.api.host(id).signInWithToken(TOKEN)
    await vi.waitFor(() => expect(answer).toBeDefined())
    await fixture.api.hosts.remove(id)
    answer?.()
    await signIn.catch(() => {})
    expect(fixture.store.values.size).toBe(0)
  })
})

describe('deleting drafts and offline copies with the host', () => {
  const savedCopy = (hostId: HostId): OfflineTranscript => ({
    schema: 1 as const, hostId, sessionId: 's-1', title: 'Saved chat', savedAt: 10, openedAt: 10,
    complete: true, firstOrdinal: 0, rows: [{ role: 'user', row_kind: 'message', text: 'Hello' }]
  })

  async function seed(fixture: ReturnType<typeof createTestAppApi>, hostId: HostId): Promise<void> {
    await fixture.api.drafts.set(hostId, 's-1', 'kept until sign-out')
    await fixture.api.offline.put(savedCopy(hostId))
  }

  function watch(fixture: ReturnType<typeof createTestAppApi>): string[] {
    const events: string[] = []
    const deleteSecret = fixture.store.delete.bind(fixture.store)
    vi.spyOn(fixture.store, 'delete').mockImplementation(async key => {
      events.push(`secret delete ${key}`)
      await deleteSecret(key)
    })
    const deleteDocument = fixture.documents.delete.bind(fixture.documents)
    vi.spyOn(fixture.documents, 'delete').mockImplementation(async key => {
      events.push(`document delete ${key}`)
      await deleteDocument(key)
    })
    const deleteOffline = fixture.offline.delete.bind(fixture.offline)
    vi.spyOn(fixture.offline, 'delete').mockImplementation(async (hostId, sessionId) => {
      events.push(`offline delete ${hostId}/${sessionId}`)
      await deleteOffline(hostId, sessionId)
    })
    return events
  }

  it('deletes drafts and offline copies on sign-out, after the sign-in is gone, keeping the host', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(ME) })
    const keep = await fixture.api.hosts.add(draft({ baseUrl: 'https://other.example' }))
    const id = await fixture.api.hosts.add(draft())
    await fixture.api.host(id).signInWithToken(TOKEN)
    await seed(fixture, id)
    await seed(fixture, keep)
    const events = watch(fixture)

    await fixture.api.host(id).signOut()

    const authIndex = events.indexOf(`secret delete ${authSecretKey(id)}`)
    const draftIndex = events.indexOf(`document delete ${draftKey(id)}`)
    const offlineIndex = events.indexOf(`offline delete ${id}/s-1`)
    expect(authIndex).toBeGreaterThan(-1)
    expect(authIndex).toBeLessThan(draftIndex)
    expect(draftIndex).toBeLessThan(offlineIndex)
    expect(await fixture.api.host(id).authState()).toEqual({ kind: 'signedOut' })
    expect(await fixture.api.drafts.get(id, 's-1')).toBeUndefined()
    expect(fixture.documents.values.has(draftKey(id))).toBe(false)
    expect((await fixture.offline.list()).filter(entry => entry.hostId === id)).toEqual([])
    expect(await fixture.api.drafts.get(keep, 's-1')).toBe('kept until sign-out')
    expect((await fixture.offline.list()).filter(entry => entry.hostId === keep)).toHaveLength(1)
    expect((await fixture.api.hosts.list()).map(host => host.id).sort()).toEqual([keep, id].sort())
  })

  it('deletes drafts and offline copies when the URL changes, after the sign-in is gone', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(ME) })
    const keep = await fixture.api.hosts.add(draft({ baseUrl: 'https://other.example' }))
    const id = await fixture.api.hosts.add(draft())
    await fixture.api.host(id).signInWithToken(TOKEN)
    await seed(fixture, id)
    await seed(fixture, keep)
    const events = watch(fixture)

    await fixture.api.hosts.update(id, draft({ baseUrl: 'https://changed.example' }))

    const authIndex = events.indexOf(`secret delete ${authSecretKey(id)}`)
    const draftIndex = events.indexOf(`document delete ${draftKey(id)}`)
    const offlineIndex = events.indexOf(`offline delete ${id}/s-1`)
    expect(authIndex).toBeGreaterThan(-1)
    expect(authIndex).toBeLessThan(draftIndex)
    expect(draftIndex).toBeLessThan(offlineIndex)
    expect(fixture.documents.values.has(draftKey(id))).toBe(false)
    expect((await fixture.offline.list()).filter(entry => entry.hostId === id)).toEqual([])
    expect((await fixture.api.hosts.list()).find(host => host.id === id)?.baseUrl)
      .toBe('https://changed.example')
    expect(await fixture.api.drafts.get(keep, 's-1')).toBe('kept until sign-out')
    expect((await fixture.offline.list()).filter(entry => entry.hostId === keep)).toHaveLength(1)
  })

  it('still aborts a sign-in and reports signedOut when URL cleanup cannot delete offline copies', async () => {
    const inner = new MemoryOfflineTranscriptBackend()
    let failDelete = false
    const backend: OfflineTranscriptBackend = {
      read: (hostId, sessionId) => inner.read(hostId, sessionId),
      write: copy => inner.write(copy),
      commit: (hostId, sessionId) => inner.commit(hostId, sessionId),
      list: () => inner.list(),
      async delete(hostId, sessionId) {
        if (failDelete) throw new Error('disk full')
        await inner.delete(hostId, sessionId)
      }
    }
    let answer: (() => void) | undefined
    const transport = new FakeTransport(ME, () => new Promise(resolve => {
      answer = () => resolve(ME)
    }))
    const fixture = createTestAppApi({ transport, offline: backend })
    const id = await fixture.api.hosts.add(draft())
    await fixture.api.host(id).signInWithToken(TOKEN)
    await seed(fixture, id)
    failDelete = true
    const seen = vi.fn()
    fixture.api.onAuthState(seen)

    let release = () => {}
    let reached = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const atGate = new Promise<void>(resolve => { reached = resolve })
    const setDocument = fixture.documents.set.bind(fixture.documents)
    vi.spyOn(fixture.documents, 'set').mockImplementation(async (key, value) => {
      if (key === 'hosts') {
        reached()
        await gate
      }
      await setDocument(key, value)
    })

    const updated = fixture.api.hosts.update(id, draft({ baseUrl: 'https://changed.example', headers: [] }))
      .catch((error: unknown) => error)
    await atGate
    // A sign-in begun from the old configuration while the new URL is being written.
    let settled = false
    const signIn = fixture.api.host(id).signInWithToken(TOKEN).catch((error: unknown) => error)
      .finally(() => { settled = true })
    release()
    await vi.waitFor(() => expect(answer !== undefined || settled).toBe(true))

    const failure = await updated
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe('disk full')
    answer?.()
    await signIn

    expect(seen).toHaveBeenCalledWith(id, { kind: 'signedOut' })
    expect(fixture.store.values.has(authSecretKey(id))).toBe(false)
    expect(fixture.store.values.has(headerSecretKey(id, 0))).toBe(false)
    expect((await fixture.api.hosts.list()).find(host => host.id === id)?.baseUrl)
      .toBe('https://changed.example')
    expect(await fixture.api.host(id).authState()).toEqual({ kind: 'signedOut' })
  })

  it('discards an offline copy staged while its host signs out', async () => {
    const inner = new MemoryOfflineTranscriptBackend()
    let releaseWrite = () => {}
    let writeStarted = () => {}
    const started = new Promise<void>(resolve => { writeStarted = resolve })
    const gate = new Promise<void>(resolve => { releaseWrite = resolve })
    let commits = 0
    const backend: OfflineTranscriptBackend = {
      read: (hostId, sessionId) => inner.read(hostId, sessionId),
      async write(copy) {
        writeStarted()
        await gate
        await inner.write(copy)
      },
      async commit(hostId, sessionId) {
        commits += 1
        await inner.commit(hostId, sessionId)
      },
      delete: (hostId, sessionId) => inner.delete(hostId, sessionId),
      list: () => inner.list()
    }
    const fixture = createTestAppApi({ offline: backend })
    const id = await fixture.api.hosts.add(draft())

    const put = fixture.api.offline.put(savedCopy(id))
    await started
    await fixture.api.host(id).signOut()
    releaseWrite()

    expect(await kindOf(put)).toBe('unknownHost')
    expect(commits).toBe(0)
    expect(await inner.list()).toEqual([])
    expect(await inner.read(id, 's-1')).toBeNull()
    await expect(inner.commit(id, 's-1')).rejects.toThrow()
  })

  it('refuses a draft write queued behind its host sign-out', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    await fixture.api.drafts.set(id, 's-1', 'before sign-out')
    let release = () => {}
    let reached = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const atGate = new Promise<void>(resolve => { reached = resolve })
    const deleteDocument = fixture.documents.delete.bind(fixture.documents)
    vi.spyOn(fixture.documents, 'delete').mockImplementation(async key => {
      if (key === draftKey(id)) {
        reached()
        await gate
      }
      await deleteDocument(key)
    })

    const signedOut = fixture.api.host(id).signOut()
    await atGate
    const written = fixture.api.drafts.set(id, 's-1', 'written during sign-out')
    release()
    await signedOut

    expect(await kindOf(written)).toBe('unknownHost')
    expect(fixture.documents.values.has(draftKey(id))).toBe(false)
    expect(await fixture.api.drafts.get(id, 's-1')).toBeUndefined()
  })

  it('keeps drafts and offline copies when an edit leaves the URL alone', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    await seed(fixture, id)

    await fixture.api.hosts.update(id, draft({ displayName: 'Renamed' }))

    expect(await fixture.api.drafts.get(id, 's-1')).toBe('kept until sign-out')
    expect(await fixture.api.offline.get(id, 's-1')).toMatchObject({ sessionId: 's-1' })
  })

  it('deletes nothing when a sign-in expires', async () => {
    const fixture = createTestAppApi({
      transport: new FakeTransport(ME, jsonResponse(401, { error: 'session_expired' }))
    })
    const id = await fixture.api.hosts.add(draft())
    await fixture.api.host(id).signInWithToken(TOKEN)
    await seed(fixture, id)
    await fixture.api.sessions.store(id, { schema: 2, fetchedAt: 5, sessions: [], archived: [] })
    const seen: AuthState[] = []
    fixture.api.onAuthState((_hostId, state) => seen.push(state))

    await expect(fixture.api.host(id).request('GET', '/api/sessions'))
      .rejects.toMatchObject({ detail: { kind: 'sessionExpired' } })

    expect(await fixture.api.host(id).authState()).toEqual({ kind: 'expired' })
    expect(seen.at(-1)).toEqual({ kind: 'expired' })
    expect(await fixture.api.drafts.get(id, 's-1')).toBe('kept until sign-out')
    expect(await fixture.api.offline.get(id, 's-1')).toMatchObject({ sessionId: 's-1' })
    expect(await fixture.api.sessions.cached(id)).toMatchObject({ fetchedAt: 5 })
    expect((await fixture.api.hosts.list()).map(host => host.id)).toEqual([id])
  })

  it('clears the offline store on reset, even when the documents are unreadable', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    await seed(fixture, id)
    fixture.documents.values.set('hosts', '{')

    await fixture.api.reset()

    expect(await fixture.offline.list()).toEqual([])
    expect(fixture.documents.values.size).toBe(0)
    expect(fixture.store.values.size).toBe(0)
  })
})

describe('results carry no secret', () => {
  it('never returns a header value or token from list, the cache or auth state', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(ME, STATUS) })
    const results: unknown[] = []
    fixture.api.onAuthState((hostId, state) => results.push(hostId, state))
    fixture.api.hosts.onChange(() => results.push('changed'))
    const id = await fixture.api.hosts.add(draft({ headers: [
      { name: 'CF-Access-Client-Secret', value: HEADER_VALUE }, { name: 'X-Other', value: `${HEADER_VALUE}-2` }
    ] }))
    results.push(id)
    results.push(await fixture.api.host(id).signInWithToken(TOKEN))
    results.push(await fixture.api.host(id).authState())
    results.push(await fixture.api.host(id).status())
    results.push(await fixture.api.sessions.store(id, { schema: 2, fetchedAt: 1, sessions: [], archived: [] }))
    results.push(await fixture.api.sessions.cached(id))
    results.push(await fixture.api.hosts.update(id, draft({ displayName: 'Renamed' })))
    results.push(await fixture.api.hosts.markUsed(id))
    results.push(await fixture.api.hosts.list())
    results.push(await fixture.api.secretsPersist())
    results.push(await fixture.api.hosts.add(draft({ baseUrl: 'http://hermes.example' })).catch((e: unknown) => e))
    results.push(await fixture.api.hosts.add(draft({ headers: [{ name: 'Authorization', value: HEADER_VALUE }] }))
      .catch((e: unknown) => e))
    fixture.store.values.delete(headerSecretKey(id, 0))
    results.push(await fixture.api.host(id).status().catch((e: unknown) => e))

    const text = JSON.stringify(results, (_key, value: unknown) =>
      value instanceof Error ? { ...value, message: value.message, name: value.name } : value)
    expect(text).toContain('Renamed')
    for (const secret of [HEADER_VALUE, TOKEN]) expect(text).not.toContain(secret)
    expect([...fixture.documents.values.values()].join('\n')).not.toContain(HEADER_VALUE)
  })
})

describe('secretsPersist', () => {
  it('says whether sign-in survives a restart', async () => {
    expect(await createTestAppApi().api.secretsPersist()).toBe(true)
    expect(await createTestAppApi({ secretsPersist: false }).api.secretsPersist()).toBe(false)
  })
})

describe('the install document', () => {
  const protectedStates = [
    ['unreadable', '{'],
    ['newer', JSON.stringify({ schema: 2 })]
  ] as const

  it.each(protectedStates)('stops every host operation while it is %s and changes neither store', async kind => {
    const store = new MemorySecretStore()
    store.values.set(SECRET_HOST_INDEX, JSON.stringify(['seeded']))
    store.values.set(authSecretKey('seeded'), TOKEN)
    const fixture = createTestAppApi({ install: kind, store })
    const documents = new Map(fixture.documents.values)
    const secrets = new Map(fixture.store.values)

    expect(await kindOf(fixture.api.hosts.list())).toBe(kind)
    expect(await kindOf(fixture.api.hosts.add(draft()))).toBe(kind)
    expect(await kindOf(fixture.api.hosts.update('seeded', draft()))).toBe(kind)
    expect(await kindOf(fixture.api.hosts.remove('seeded'))).toBe(kind)
    expect(await kindOf(fixture.api.hosts.markUsed('seeded'))).toBe(kind)
    expect(await kindOf(fixture.api.host('seeded').status())).toBe(kind)

    expect(fixture.documents.values).toEqual(documents)
    expect(fixture.store.values).toEqual(secrets)
  })

  it.each(protectedStates)('resets a %s install, and hosts work again afterwards', async kind => {
    const fixture = createTestAppApi({ install: kind })
    expect(await kindOf(fixture.api.hosts.add(draft()))).toBe(kind)

    await fixture.api.reset()

    expect(await fixture.api.hosts.list()).toEqual([])
    const id = await fixture.api.hosts.add(draft())
    expect(await fixture.api.hosts.list()).toMatchObject([{ id }])
    expect(fixture.documents.values.has('install')).toBe(true)
  })

  it('runs the reinstall cleanup before the first host operation returns when absent', async () => {
    const store = new MemorySecretStore()
    store.values.set(SECRET_HOST_INDEX, JSON.stringify(['old-host']))
    store.values.set(authSecretKey('old-host'), TOKEN)
    store.values.set(headerSecretKey('old-host', 0), HEADER_VALUE)
    const fixture = createTestAppApi({ install: 'absent', store })
    const events: string[] = []
    const deleteSecret = store.delete.bind(store)
    vi.spyOn(store, 'delete').mockImplementation(async key => { events.push(`delete ${key}`); await deleteSecret(key) })
    const setDocument = fixture.documents.set.bind(fixture.documents)
    vi.spyOn(fixture.documents, 'set').mockImplementation(async (key, value) => {
      events.push(`set ${key} with ${store.values.size} secrets left`)
      await setDocument(key, value)
    })

    expect(await fixture.api.hosts.list()).toEqual([])

    const indexDelete = events.indexOf(`delete ${SECRET_HOST_INDEX}`)
    expect(indexDelete).toBeGreaterThan(-1)
    // Every key of every indexed host goes first, then the index, then the install document.
    expect(events.indexOf(`delete ${authSecretKey('old-host')}`)).toBeLessThan(indexDelete)
    expect(events.indexOf(`delete ${headerSecretKey('old-host', 0)}`)).toBeLessThan(indexDelete)
    expect(events.at(-1)).toBe('set install with 0 secrets left')
    expect(fixture.store.values.size).toBe(0)
    expect(fixture.documents.values.has('install')).toBe(true)
  })

  it('offers the same reset when an absent install’s index cannot be read', async () => {
    const store = new MemorySecretStore()
    store.values.set(SECRET_HOST_INDEX, 'not json')
    store.values.set(authSecretKey('old-host'), TOKEN)
    const fixture = createTestAppApi({ install: 'absent', store })

    // A retry can never make the index readable; Reset Xolo deletes it (§4.3).
    expect(await kindOf(fixture.api.hosts.list())).toBe('unreadable')

    await fixture.api.reset()

    expect(fixture.store.values.has(SECRET_HOST_INDEX)).toBe(false)
    const id = await fixture.api.hosts.add(draft())
    expect(await fixture.api.hosts.list()).toMatchObject([{ id }])
  })

  it('leaves an ok install document alone', async () => {
    const fixture = createTestAppApi({ install: 'ok' })
    const bytes = fixture.documents.values.get('install')

    const id = await fixture.api.hosts.add(draft())

    expect(await fixture.api.hosts.list()).toMatchObject([{ id }])
    expect(fixture.documents.values.get('install')).toBe(bytes)
  })
})

describe('reset', () => {
  /** Every secret key of a host, as the cleanup enumerates them. */
  const keysOf = (id: string) => [authSecretKey(id), ...Array.from({ length: MAX_HEADERS }, (_, n) => headerSecretKey(id, n))]

  function watched(fixture: ReturnType<typeof createTestAppApi>) {
    const events: string[] = []
    const del = fixture.store.delete.bind(fixture.store)
    vi.spyOn(fixture.store, 'delete').mockImplementation(async key => { events.push(`secret delete ${key}`); await del(key) })
    const reset = fixture.documents.reset.bind(fixture.documents)
    vi.spyOn(fixture.documents, 'reset').mockImplementation(async () => {
      events.push('documents reset')
      expect(fixture.store.values.size).toBe(0)
      await reset()
    })
    const deleteDocument = vi.spyOn(fixture.documents, 'delete')
    return { events, deleteDocument }
  }

  it('deletes every secret, then resets the documents, and never deletes documents one by one', async () => {
    const fixture = createTestAppApi({ transport: new FakeTransport(ME) })
    const one = await fixture.api.hosts.add(draft())
    const two = await fixture.api.hosts.add(draft({ baseUrl: 'https://two.example' }))
    await fixture.api.host(two).signInWithToken(TOKEN)
    await fixture.api.sessions.store(one, { schema: 2, fetchedAt: 1, sessions: [], archived: [] })
    const seen = vi.fn()
    fixture.api.onAuthState(seen)
    const changed = vi.fn()
    fixture.api.hosts.onChange(changed)
    const { events, deleteDocument } = watched(fixture)

    await fixture.api.reset()

    expect(events.at(-1)).toBe('documents reset')
    expect(events).toEqual(expect.arrayContaining([...keysOf(one), ...keysOf(two), SECRET_HOST_INDEX]
      .map(key => `secret delete ${key}`)))
    expect(deleteDocument).not.toHaveBeenCalled()
    expect(fixture.store.values.size).toBe(0)
    expect(fixture.documents.values.size).toBe(0)
    expect(seen).toHaveBeenCalledWith(two, { kind: 'signedOut' })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(await fixture.api.hosts.list()).toEqual([])
    expect(await kindOf(fixture.api.host(two).authState())).toBe('unknownHost')
  })

  it.each([
    ['unreadable', '{'],
    ['newer', JSON.stringify({ schema: 2 })]
  ])('works when the stored documents are %s', async (_name, raw) => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    fixture.documents.values.set('hosts', raw)
    fixture.documents.values.set('install', raw)
    fixture.documents.values.set(`sessions.${id}`, raw)
    expect(await kindOf(fixture.api.hosts.list())).not.toBe('')
    const { events, deleteDocument } = watched(fixture)

    await fixture.api.reset()

    expect(events).toEqual([...keysOf(id), SECRET_HOST_INDEX].map(key => `secret delete ${key}`).concat('documents reset'))
    expect(deleteDocument).not.toHaveBeenCalled()
    expect(fixture.store.values.size).toBe(0)
    expect(fixture.documents.values.size).toBe(0)
    // The app starts over as a fresh install.
    await fixture.api.hosts.add(draft())
    expect(fixture.documents.values.has('install')).toBe(true)
  })

  it('also deletes the secrets of hosts an unreadable index lost', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    fixture.store.values.set(SECRET_HOST_INDEX, 'not json')
    await fixture.api.reset()
    expect(fixture.store.values.size).toBe(0)
    expect(keysOf(id).some(key => fixture.store.values.has(key))).toBe(false)
  })

  it('leaves the documents alone when a secret cannot be deleted', async () => {
    const fixture = createTestAppApi()
    await fixture.api.hosts.add(draft())
    vi.spyOn(fixture.store, 'delete').mockRejectedValueOnce(new Error('keychain locked'))
    const reset = vi.spyOn(fixture.documents, 'reset')
    expect(await kindOf(fixture.api.reset())).toBe('storage')
    expect(reset).not.toHaveBeenCalled()
    expect(await fixture.api.hosts.list()).toHaveLength(1)
  })

  it('works through a fake DocumentStore that cannot read anything', async () => {
    const store = new MemorySecretStore()
    store.values.set(SECRET_HOST_INDEX, JSON.stringify(['h1']))
    store.values.set(authSecretKey('h1'), 'stored-session')
    const documents = new MemoryDocumentStore()
    vi.spyOn(documents, 'get').mockResolvedValue({ kind: 'unreadable' })
    const reset = vi.spyOn(documents, 'reset').mockResolvedValue()
    const deleteDocument = vi.spyOn(documents, 'delete')
    const fixture = createTestAppApi({ documents, store })
    await fixture.api.reset()
    expect(store.values.size).toBe(0)
    expect(reset).toHaveBeenCalledTimes(1)
    expect(deleteDocument).not.toHaveBeenCalled()
  })
})
