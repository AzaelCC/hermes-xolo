import { describe, expect, it, vi } from 'vitest'
import {
  createDocumentStore,
  decodeDocument,
  INSTALL_DOCUMENT_KEY,
  type DocumentSchema,
  type HostsDocument,
  type InstallDocument,
  type SessionListDocument
} from './index'
import { MemoryDocumentStore } from './testing'

const install: InstallDocument = { schema: 1, installId: 'installation', createdAt: 100 }
const hosts: HostsDocument = {
  schema: 1,
  hosts: [{
    id: 'host-a', displayName: 'Home', baseUrl: 'https://home.example/prefix',
    allowCleartext: false, profile: 'work', headerNames: ['CF-Access-Client-Secret'],
    createdAt: 100, lastUsedAt: 200
  }]
}
const sessions: SessionListDocument = {
  schema: 2, fetchedAt: 200,
  sessions: [{ sessionId: 'session-a', title: 'Chat', preview: 'Hello', lastActiveAt: 100, messageCount: 2, archived: false }],
  archived: [{ sessionId: 'session-b', title: 'Old', untitled: true, lastActiveAt: 1, messageCount: 0, archived: true }]
}

describe('documents', () => {
  it('stores every document type as JSON and lists and deletes by key', async () => {
    const store = new MemoryDocumentStore()
    expect(await store.get('install')).toEqual({ kind: 'absent' })
    for (const [key, value] of [['install', install], ['hosts', hosts], ['sessions.host-a', sessions]] as const) {
      await store.set(key, value)
      expect(await store.get(key)).toEqual({ kind: 'ok', value })
    }
    expect(await store.keys('sessions.')).toEqual(['sessions.host-a'])
    expect(await store.keys('')).toEqual(['hosts', 'install', 'sessions.host-a'])
    await store.delete('sessions.host-a')
    await store.delete('sessions.host-a')
    expect(await store.get('sessions.host-a')).toEqual({ kind: 'absent' })
  })

  it('resets valid, unreadable, future and unknown documents without decoding them', async () => {
    const store = new MemoryDocumentStore()
    await store.set(INSTALL_DOCUMENT_KEY, install)
    await store.set('hosts', hosts)
    store.values.set('sessions.host-a', '{invalid')
    store.values.set('future', '{"schema":2,"extra":true}')
    await store.reset()
    expect(await store.keys('')).toEqual([])
    expect(await store.get(INSTALL_DOCUMENT_KEY)).toEqual({ kind: 'absent' })
    await store.set(INSTALL_DOCUMENT_KEY, install)
    expect(await store.get(INSTALL_DOCUMENT_KEY)).toEqual({ kind: 'ok', value: install })
  })

  it('serializes reset between writes, including across wrappers sharing storage', async () => {
    const values = new Map<string, string>()
    const storage = {
      get: async (key: string) => values.get(key) ?? null,
      set: async (key: string, value: string) => { values.set(key, value) },
      delete: async (key: string) => { values.delete(key) },
      keys: async (prefix: string) => [...values.keys()].filter(key => key.startsWith(prefix))
    }
    const store = createDocumentStore(storage)
    const other = createDocumentStore(storage)
    await Promise.all([store.set('hosts', hosts), other.reset(), store.set(INSTALL_DOCUMENT_KEY, install)])
    expect(await store.keys('')).toEqual([INSTALL_DOCUMENT_KEY])
    expect(await store.get(INSTALL_DOCUMENT_KEY)).toEqual({ kind: 'ok', value: install })
  })

  it('uses a platform reset without enumerating or deleting keys and can retry failures', async () => {
    const storage = {
      get: async () => null,
      set: async () => {},
      delete: vi.fn(async () => {}),
      keys: vi.fn(async () => { throw new Error('Unreadable container') }),
      reset: vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('Reset failed')).mockResolvedValue(undefined)
    }
    const store = createDocumentStore(storage)
    await expect(store.reset()).rejects.toThrow('Reset failed')
    await store.reset()
    expect(storage.reset).toHaveBeenCalledTimes(2)
    expect(storage.keys).not.toHaveBeenCalled()
    expect(storage.delete).not.toHaveBeenCalled()
  })

  it('copies values on both write and read, like real JSON storage', async () => {
    const store = new MemoryDocumentStore()
    const document = { schema: 1, hosts: [...hosts.hosts] }
    await store.set('hosts', document)
    document.hosts.length = 0
    const result = await store.get<HostsDocument>('hosts')
    expect(result).toEqual({ kind: 'ok', value: hosts })
    if (result.kind !== 'ok') throw new Error('Expected hosts')
    result.value.hosts.length = 0
    expect(await store.get('hosts')).toEqual({ kind: 'ok', value: hosts })
  })

  it.each([
    'broken JSON', 'null', '[]', '{}', '{"schema":"1"}', '{"schema":0}',
    '{"schema":1.5}', '{"schema":-1}', '{"schema":1}',
    '{"schema":1,"installId":123,"createdAt":0}',
    '{"schema":1,"installId":"","createdAt":0}',
    '{"schema":1,"installId":"i","createdAt":-1}'
  ])('classifies an invalid install as unreadable: %s', async raw => {
    const store = new MemoryDocumentStore()
    store.values.set('install', raw)
    expect(await store.get('install')).toEqual({ kind: 'unreadable' })
  })

  it.each([
    ['hosts', { schema: 1, hosts: [{}] }],
    ['hosts', { ...hosts, hosts: [{ ...hosts.hosts[0], headerNames: [42] }] }],
    ['sessions.h', { schema: 2, fetchedAt: 0, sessions: [] }],
    ['sessions.h', { ...sessions, sessions: [{ ...sessions.sessions[0], lastActiveAt: 'now' }] }],
    ['sessions.h', { ...sessions, sessions: [{ ...sessions.sessions[0], preview: 3 }] }],
    ['sessions.h', { ...sessions, archived: [{ ...sessions.sessions[0], archived: 'yes' }] }]
  ])('validates the fields of %s', async (key, document) => {
    const store = new MemoryDocumentStore()
    store.values.set(key, JSON.stringify(document))
    expect(await store.get(key)).toEqual({ kind: 'unreadable' })
  })

  for (const [key, replacement] of [['install', install], ['hosts', hosts], ['sessions.host-a', sessions]] as const) {
    it.each([
      ['unreadable', '{invalid'],
      ['unreadable', key === 'sessions.host-a' ? '{"schema":2}' : '{"schema":1}'],
      ['newer', '{"schema":3,"future":"data"}']
    ])(`preserves a %s ${key} document on every attempted overwrite`, async (kind, raw) => {
      const store = new MemoryDocumentStore()
      store.values.set(key, raw)
      expect(await store.get(key)).toMatchObject({ kind })
      await expect(store.set(key, replacement)).rejects.toMatchObject({ kind })
      expect(store.values.get(key)).toBe(raw)
      // Only an explicit reset/delete allows a replacement.
      await store.delete(key)
      await store.set(key, replacement)
      expect(await store.get(key)).toEqual({ kind: 'ok', value: replacement })
    })
  }

  it('rejects invalid writes and preserves unknown documents', async () => {
    const store = new MemoryDocumentStore()
    await expect(store.set('hosts', { schema: 1, hosts: 'bad' })).rejects.toMatchObject({ kind: 'invalidDocument' })
    expect(await store.get('hosts')).toEqual({ kind: 'absent' })
    store.values.set('future', '{"schema":1,"something":true}')
    await expect(store.set('future', install)).rejects.toMatchObject({ kind: 'unreadable' })
    expect(store.values.get('future')).toBe('{"schema":1,"something":true}')
  })
})

describe('the session list’s migration', () => {
  it('reads a schema-1 list as an empty schema-2 one, without rewriting it', async () => {
    const store = new MemoryDocumentStore()
    const old = JSON.stringify({ schema: 1, fetchedAt: 9, sessions: [{ sessionId: 's', updatedAt: 4 }] })
    store.values.set('sessions.h', old)
    expect(await store.get('sessions.h')).toEqual({
      kind: 'ok', value: { schema: 2, fetchedAt: 0, sessions: [], archived: [] }
    })
    expect(store.values.get('sessions.h')).toBe(old)
    await store.set('sessions.h', sessions)
    expect(await store.get('sessions.h')).toEqual({ kind: 'ok', value: sessions })
  })
})

describe('schema migrations', () => {
  interface Current { schema: 3; title: string }
  const definition: DocumentSchema<Current> = {
    version: 3,
    isValid: (value): value is Current => typeof value === 'object' && value !== null &&
      'schema' in value && value.schema === 3 && 'title' in value && typeof value.title === 'string',
    migrations: {
      1: value => ({ ...(value as object), schema: 2 }),
      2: value => ({ schema: 3, title: (value as { name: string }).name })
    }
  }

  it('runs each migration on read without rewriting the original document', async () => {
    const store = new MemoryDocumentStore(() => definition)
    const raw = '{"schema":1,"name":"old title"}'
    store.values.set('example', raw)
    expect(await store.get('example')).toEqual({ kind: 'ok', value: { schema: 3, title: 'old title' } })
    expect(store.values.get('example')).toBe(raw)
    await store.set('example', { schema: 3, title: 'edited' })
    expect(await store.get('example')).toEqual({ kind: 'ok', value: { schema: 3, title: 'edited' } })
  })

  it.each([
    {},
    { 1: () => { throw new Error('broken migration') } },
    { 1: () => ({ schema: 1 }) },
    { 1: () => ({ schema: 3 }) },
    { 1: () => null },
    { 1: () => ({ schema: 2 }), 2: () => ({ schema: 3, title: 42 }) }
  ])('treats missing, failing or invalid migrations as unreadable', async migrations => {
    const store = new MemoryDocumentStore(() => ({ ...definition, migrations }))
    const raw = '{"schema":1,"name":"original"}'
    store.values.set('example', raw)
    expect(await store.get('example')).toEqual({ kind: 'unreadable' })
    await expect(store.set('example', { schema: 3, title: 'replacement' })).rejects.toMatchObject({ kind: 'unreadable' })
    expect(store.values.get('example')).toBe(raw)
  })

  it('recognizes a future schema before validating its unfamiliar shape', () => {
    expect(decodeDocument('{"schema":4,"future":true}', definition)).toEqual({ kind: 'newer', schema: 4 })
  })
})
