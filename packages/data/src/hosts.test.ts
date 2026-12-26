import { describe, expect, it, vi } from 'vitest'
import { MemorySecretStore } from '@xolo/hermes-client/testing'
import { DataError } from './errors'
import {
  DocumentHostRepository,
  editableDisplayName,
  normalizeBaseUrl,
  validateDraft,
  type HostDraft,
  type HostSummary
} from './hosts'
import { draftKey } from './drafts'
import { authSecretKey, headerSecretKey, MAX_HEADERS, MAX_HOSTS, SECRET_HOST_INDEX } from './index'
import { countingRandom, createTestAppApi, MemoryDocumentStore } from './testing'

const draft = (overrides: Partial<HostDraft> = {}): HostDraft =>
  ({ baseUrl: 'https://hermes.example', allowCleartext: false, headers: [], ...overrides })

async function kindOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => undefined, (e: unknown) => e)
  expect(error).toBeInstanceOf(DataError)
  return (error as DataError).kind
}

function repository(fixture: ReturnType<typeof createTestAppApi>) {
  return new DocumentHostRepository({
    documents: fixture.documents, secrets: fixture.secrets, offline: fixture.offline, random: countingRandom()
  })
}

/** Records each change to either store, in the order it reaches the backing storage. */
function recordChanges(fixture: ReturnType<typeof createTestAppApi>): string[] {
  const events: string[] = []
  const { store, documents } = fixture
  const set = store.set.bind(store)
  const del = store.delete.bind(store)
  vi.spyOn(store, 'set').mockImplementation(async (key, value) => { events.push(`secret set ${key}`); await set(key, value) })
  vi.spyOn(store, 'delete').mockImplementation(async key => { events.push(`secret delete ${key}`); await del(key) })
  const setDocument = documents.set.bind(documents)
  const deleteDocument = documents.delete.bind(documents)
  vi.spyOn(documents, 'set').mockImplementation(async (key, value) => {
    events.push(`document set ${key}`)
    await setDocument(key, value)
  })
  vi.spyOn(documents, 'delete').mockImplementation(async key => {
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

describe('normalizeBaseUrl', () => {
  it.each([
    ['HTTPS://Hermes.Example:443/', 'https://hermes.example'],
    ['  https://hermes.example/prefix//  ', 'https://hermes.example/prefix'],
    ['https://hermes.example:8443/a/b', 'https://hermes.example:8443/a/b']
  ])('normalises %s', (input, expected) => {
    expect(normalizeBaseUrl(input, false)).toBe(expected)
  })

  it.each([
    'hermes.example', 'ftp://hermes.example', 'wss://hermes.example', 'https://user:pw@hermes.example',
    'https://hermes.example/?a=1', 'https://hermes.example/?', 'https://hermes.example/#top', 'not a url'
  ])('refuses %s', input => {
    expect(() => normalizeBaseUrl(input, false)).toThrow(expect.objectContaining({ kind: 'invalidUrl' }))
  })

  it.each([
    ['http://hermes.example', true],
    ['http://8.8.8.8', true],
    ['http://192.168.1.20:8642', false],
    ['http://nas.tail1234.ts.net', false]
  ])('applies the cleartext rule of design 0001 §3.2 to %s (opt-in %s)', (input, allow) => {
    expect(() => normalizeBaseUrl(input, allow)).toThrow(expect.objectContaining({ kind: 'cleartextRefused' }))
  })

  it.each(['http://192.168.1.20:8642', 'http://100.64.1.2', 'http://nas.tail1234.ts.net/hermes'])(
    'accepts the opted-in local host %s', input => {
      expect(normalizeBaseUrl(input, true)).toBe(input)
    })
})

describe('editableDisplayName', () => {
  const summary = (overrides: Partial<HostSummary> = {}): HostSummary => ({
    id: 'host-id', displayName: 'hermes.example', baseUrl: 'https://hermes.example',
    allowCleartext: false, headerNames: [], lastUsedAt: 0, ...overrides
  })

  it('leaves a typed name alone', () => {
    expect(editableDisplayName(summary({ displayName: 'Work' }))).toBe('Work')
  })

  it('treats a name equal to the URL host as derived', () => {
    expect(editableDisplayName(summary())).toBe('')
  })

  it('derives the name with the port, as validateDraft does', () => {
    const valid = validateDraft({ baseUrl: 'http://192.168.1.2:8080', allowCleartext: true, headers: [] })
    expect(valid.displayName).toBe('192.168.1.2:8080')
    expect(editableDisplayName(summary({ baseUrl: valid.baseUrl, displayName: valid.displayName }))).toBe('')
  })
})

describe('add', () => {
  it('stores a normalised host and its header values only in the secret store', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft({
      baseUrl: 'https://Hermes.Example/prefix/', profile: ' work ', displayName: '  ',
      headers: [{ name: 'CF-Access-Client-Id', value: 'id-value-1' }, { name: 'CF-Access-Client-Secret', value: 'secret-value-2' }]
    }))
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(await fixture.api.hosts.list()).toEqual([{
      id, displayName: 'hermes.example', baseUrl: 'https://hermes.example/prefix', allowCleartext: false,
      profile: 'work', headerNames: ['CF-Access-Client-Id', 'CF-Access-Client-Secret'], lastUsedAt: 1_000
    }])
    const stored = [...fixture.documents.values.values()].join('\n')
    expect(stored).not.toContain('id-value-1')
    expect(stored).not.toContain('secret-value-2')
    expect(fixture.store.values.get(headerSecretKey(id, 0))).toBe('id-value-1')
    expect(fixture.store.values.get(headerSecretKey(id, 1))).toBe('secret-value-2')
    expect(JSON.parse(fixture.store.values.get(SECRET_HOST_INDEX) ?? '[]')).toEqual([id])

    const config = await repository(fixture).config(id)
    expect(config).toMatchObject({ id, baseUrl: 'https://hermes.example/prefix', allowCleartext: false, profile: 'work' })
    expect(config.customHeaders.map(header => [header.name, header.value.reveal()])).toEqual([
      ['CF-Access-Client-Id', 'id-value-1'], ['CF-Access-Client-Secret', 'secret-value-2']
    ])
  })

  it('keeps the cleartext opt-in only for http', async () => {
    const { api } = createTestAppApi()
    await api.hosts.add(draft({ allowCleartext: true }))
    await api.hosts.add(draft({ baseUrl: 'http://192.168.1.20:8642', allowCleartext: true }))
    expect((await api.hosts.list()).map(host => host.allowCleartext)).toEqual([false, true])
  })

  it('cannot add a cleartext URL that design 0001 §3.2 refuses', async () => {
    const fixture = createTestAppApi()
    expect(await kindOf(fixture.api.hosts.add(draft({ baseUrl: 'http://hermes.example', allowCleartext: true }))))
      .toBe('cleartextRefused')
    expect(await kindOf(fixture.api.hosts.add(draft({ baseUrl: 'http://192.168.1.20' })))).toBe('cleartextRefused')
    expect(await fixture.api.hosts.list()).toEqual([])
    expect(fixture.store.values.size).toBe(0)
  })

  it(`refuses host ${MAX_HOSTS + 1}`, async () => {
    const fixture = createTestAppApi()
    for (let n = 0; n < MAX_HOSTS; n += 1) await fixture.api.hosts.add(draft({ headers: [{ name: 'X-N', value: `v${n}` }] }))
    const before = new Map(fixture.store.values)
    expect(await kindOf(fixture.api.hosts.add(draft({ headers: [{ name: 'X-N', value: 'one-too-many' }] }))))
      .toBe('tooManyHosts')
    expect(await fixture.api.hosts.list()).toHaveLength(MAX_HOSTS)
    expect(fixture.store.values).toEqual(before)
  })

  it(`refuses header ${MAX_HEADERS + 1}`, async () => {
    const fixture = createTestAppApi()
    const headers = Array.from({ length: MAX_HEADERS + 1 }, (_, n) => ({ name: `X-H${n}`, value: 'v' }))
    expect(await kindOf(fixture.api.hosts.add(draft({ headers })))).toBe('tooManyHeaders')
    await fixture.api.hosts.add(draft({ headers: headers.slice(0, MAX_HEADERS) }))
    expect((await fixture.api.hosts.list())[0]?.headerNames).toHaveLength(MAX_HEADERS)
  })

  it.each([
    ['a managed header', [{ name: 'Authorization', value: 'v' }]],
    ['a managed header in any case', [{ name: 'x-hermes-session-token', value: 'v' }]],
    ['a duplicate name', [{ name: 'X-A', value: 'v' }, { name: 'x-a', value: 'w' }]],
    ['a name with a space', [{ name: 'X A', value: 'v' }]],
    ['an empty name', [{ name: '', value: 'v' }]],
    ['an empty value', [{ name: 'X-A', value: '' }]],
    ['a value with a line break', [{ name: 'X-A', value: 'v\r\nX-B: w' }]]
  ])('refuses %s', async (_name, headers) => {
    const { api } = createTestAppApi()
    expect(await kindOf(api.hosts.add(draft({ headers })))).toBe('invalidHeader')
  })

  it.each([
    ['unreadable', '{', 'unreadable'],
    ['newer', JSON.stringify({ schema: 2, hosts: [] }), 'newer']
  ])('never writes over an %s hosts document', async (_name, raw, kind) => {
    const fixture = createTestAppApi()
    fixture.documents.values.set('hosts', raw)
    expect(await kindOf(fixture.api.hosts.list())).toBe(kind)
    expect(await kindOf(fixture.api.hosts.add(draft({ headers: [{ name: 'X-A', value: 'v' }] })))).toBe(kind)
    expect(fixture.documents.values.get('hosts')).toBe(raw)
    expect(fixture.store.values.size).toBe(0)
  })

  it('removes the values it wrote when the document cannot be written', async () => {
    const fixture = createTestAppApi()
    vi.spyOn(fixture.documents, 'set').mockRejectedValueOnce(new DataError('storage'))
    expect(await kindOf(fixture.api.hosts.add(draft({ headers: [{ name: 'X-A', value: 'v' }] })))).toBe('storage')
    expect(fixture.store.values.size).toBe(0)
  })
})

describe('update', () => {
  it('replaces header values, deletes slots no longer used and keeps the timestamps', async () => {
    let now = 1_000
    const fixture = createTestAppApi({ now: () => now })
    const id = await fixture.api.hosts.add(draft({
      headers: [{ name: 'X-A', value: 'a1' }, { name: 'X-B', value: 'b1' }, { name: 'X-C', value: 'c1' }]
    }))
    now = 2_000
    await fixture.api.hosts.update(id, draft({ displayName: 'Work', headers: [{ name: 'X-B', value: 'b2' }] }))
    expect(await fixture.api.hosts.list()).toEqual([{
      id, displayName: 'Work', baseUrl: 'https://hermes.example', allowCleartext: false, headerNames: ['X-B'], lastUsedAt: 1_000
    }])
    expect([...fixture.store.values.keys()].sort()).toEqual([SECRET_HOST_INDEX, headerSecretKey(id, 0)].sort())
    expect(fixture.store.values.get(headerSecretKey(id, 0))).toBe('b2')
    expect(JSON.parse(fixture.documents.values.get('hosts') ?? '{}').hosts[0].createdAt).toBe(1_000)
  })

  it('deletes the stored session when the URL changes, and only then', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    fixture.store.values.set(authSecretKey(id), 'stored-session')
    await fixture.api.hosts.update(id, draft({ baseUrl: 'https://HERMES.example/', displayName: 'Same URL' }))
    expect(fixture.store.values.has(authSecretKey(id))).toBe(true)
    await fixture.api.hosts.update(id, draft({ baseUrl: 'https://other.example' }))
    expect(fixture.store.values.has(authSecretKey(id))).toBe(false)
  })

  it('puts the old header values back when the document cannot be written', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft({ headers: [{ name: 'X-A', value: 'a1' }] }))
    vi.spyOn(fixture.documents, 'set').mockRejectedValueOnce(new DataError('storage'))
    expect(await kindOf(fixture.api.hosts.update(id, draft({
      headers: [{ name: 'X-B', value: 'b2' }, { name: 'X-C', value: 'c2' }]
    })))).toBe('storage')
    expect((await fixture.api.hosts.list())[0]?.headerNames).toEqual(['X-A'])
    expect([...fixture.store.values.keys()].sort()).toEqual([SECRET_HOST_INDEX, headerSecretKey(id, 0)].sort())
    expect(fixture.store.values.get(headerSecretKey(id, 0))).toBe('a1')
  })

  it('refuses an unknown host and an invalid draft without changing anything', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft({ headers: [{ name: 'X-A', value: 'a1' }] }))
    expect(await kindOf(fixture.api.hosts.update('missing', draft()))).toBe('unknownHost')
    expect(await kindOf(fixture.api.hosts.update(id, draft({ baseUrl: 'http://hermes.example' })))).toBe('cleartextRefused')
    expect(fixture.store.values.get(headerSecretKey(id, 0))).toBe('a1')
  })
})

describe('remove', () => {
  it('deletes its secrets, then its cache, drafts and offline copies, then its entry', async () => {
    const fixture = createTestAppApi()
    const keep = await fixture.api.hosts.add(draft({ headers: [{ name: 'X-A', value: 'kept' }] }))
    const id = await fixture.api.hosts.add(draft({ headers: [{ name: 'X-A', value: 'gone' }] }))
    fixture.store.values.set(authSecretKey(id), 'stored-session')
    await fixture.api.sessions.store(id, { schema: 2, fetchedAt: 5, sessions: [], archived: [] })
    await fixture.api.drafts.set(id, 's-1', 'kept until removed')
    await fixture.api.offline.put({
      schema: 1, hostId: id, sessionId: 's-1', title: 'Saved chat', savedAt: 10, openedAt: 10,
      complete: true, firstOrdinal: 0, rows: [{ role: 'user', row_kind: 'message', text: 'Hello' }]
    })
    const events = recordChanges(fixture)

    await fixture.api.hosts.remove(id)

    const hostKeys = [authSecretKey(id), ...Array.from({ length: MAX_HEADERS }, (_, slot) => headerSecretKey(id, slot))]
    expect(events).toEqual([
      ...hostKeys.map(key => `secret delete ${key}`),
      `secret set ${SECRET_HOST_INDEX}`,
      `document delete sessions.${id}`,
      `document delete drafts.${id}`,
      `offline delete ${id}/s-1`,
      'document set hosts'
    ])
    expect((await fixture.api.hosts.list()).map(host => host.id)).toEqual([keep])
    expect(JSON.parse(fixture.store.values.get(SECRET_HOST_INDEX) ?? '[]')).toEqual([keep])
    expect(fixture.store.values.get(headerSecretKey(keep, 0))).toBe('kept')
    expect(await fixture.api.sessions.cached(id)).toBeUndefined()
    expect(fixture.documents.values.has(draftKey(id))).toBe(false)
    expect(await fixture.offline.list()).toEqual([])
  })

  it('keeps the entry when its secrets cannot be deleted, so a retry can find them', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft({ headers: [{ name: 'X-A', value: 'v' }] }))
    vi.spyOn(fixture.store, 'delete').mockRejectedValueOnce(new Error('keychain locked'))
    expect(await kindOf(fixture.api.hosts.remove(id))).toBe('storage')
    expect((await fixture.api.hosts.list()).map(host => host.id)).toEqual([id])
    await fixture.api.hosts.remove(id)
    expect(fixture.store.values.size).toBe(0)
  })
})

describe('markUsed and onChange', () => {
  it('records the time of use and tells observers of every change', async () => {
    let now = 1_000
    const { api } = createTestAppApi({ now: () => now })
    const changed = vi.fn()
    const stop = api.hosts.onChange(changed)
    const id = await api.hosts.add(draft())
    now = 3_000
    await api.hosts.markUsed(id)
    expect((await api.hosts.list())[0]?.lastUsedAt).toBe(3_000)
    await api.hosts.update(id, draft({ displayName: 'x' }))
    await api.hosts.remove(id)
    expect(changed).toHaveBeenCalledTimes(4)
    stop()
    await api.hosts.add(draft())
    expect(changed).toHaveBeenCalledTimes(4)
  })

  it('does not tell observers of a refused change', async () => {
    const { api } = createTestAppApi()
    const changed = vi.fn()
    api.hosts.onChange(changed)
    await api.hosts.add(draft({ baseUrl: 'ftp://x' })).catch(() => {})
    await api.hosts.markUsed('missing').catch(() => {})
    expect(changed).not.toHaveBeenCalled()
  })
})

describe('config', () => {
  it('fails when a header value is missing rather than send the request without it', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft({ headers: [{ name: 'X-A', value: 'v' }] }))
    fixture.store.values.delete(headerSecretKey(id, 0))
    expect(await kindOf(repository(fixture).config(id))).toBe('missingSecret')
    expect(await kindOf(repository(fixture).config('missing'))).toBe('unknownHost')
  })
})

describe('session cache', () => {
  const list = {
    schema: 2 as const, fetchedAt: 10, archived: [],
    sessions: [{ sessionId: 's1', title: 'Hello', lastActiveAt: 9, messageCount: 1, archived: false }]
  }

  it('returns the latest stored list, and nothing before one is stored', async () => {
    const { api } = createTestAppApi()
    const id = await api.hosts.add(draft())
    expect(await api.sessions.cached(id)).toBeUndefined()
    await api.sessions.store(id, list)
    expect(await api.sessions.cached(id)).toEqual(list)
  })

  it('answers nothing for a migrated schema-1 list', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    fixture.documents.values.set(`sessions.${id}`,
      JSON.stringify({ schema: 1, fetchedAt: 10, sessions: [{ sessionId: 's1', updatedAt: 9 }] }))
    expect(await fixture.api.sessions.cached(id)).toBeUndefined()
  })

  it('refuses a list for a host that is gone, even one queued behind its removal', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    const removed = repository(fixture).remove(id)
    const stored = fixture.api.sessions.store(id, list)
    await removed
    expect(await kindOf(stored)).toBe('unknownHost')
    expect(fixture.documents.values.has(`sessions.${id}`)).toBe(false)
  })

  it('leaves no list behind when a store races the removal', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    await Promise.allSettled([fixture.api.hosts.remove(id), fixture.api.sessions.store(id, list)])
    expect([...fixture.documents.values.keys()].filter(key => key.startsWith('sessions.'))).toEqual([])
  })

  it('refuses an invalid list and reports an unreadable one', async () => {
    const fixture = createTestAppApi()
    const id = await fixture.api.hosts.add(draft())
    expect(await kindOf(fixture.api.sessions.store(id, { ...list, sessions: [{ sessionId: 1 }] } as never)))
      .toBe('invalidDocument')
    fixture.documents.values.set(`sessions.${id}`, '{')
    expect(await kindOf(fixture.api.sessions.cached(id))).toBe('unreadable')
  })
})

describe('a store shared by several repositories', () => {
  it('serialises their changes to the hosts document', async () => {
    const documents = new MemoryDocumentStore()
    const store = new MemorySecretStore()
    const one = createTestAppApi({ documents, store })
    const two = createTestAppApi({ documents, store })
    await Promise.all([one.api.hosts.add(draft()), two.api.hosts.add(draft({ baseUrl: 'https://two.example' }))])
    expect(await one.api.hosts.list()).toHaveLength(2)
  })
})
