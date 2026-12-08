import { describe, expect, it } from 'vitest'
import {
  decodeDocument,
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
  schema: 1, fetchedAt: 200,
  sessions: [{ sessionId: 'session-a', title: 'Chat', preview: 'Hello', updatedAt: 100 }]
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
    ['sessions.h', { schema: 1, fetchedAt: 0, sessions: [{ sessionId: 's', updatedAt: 'now' }] }],
    ['sessions.h', { schema: 1, fetchedAt: 0, sessions: [{ sessionId: 's', updatedAt: 0, preview: 3 }] }]
  ])('validates the fields of %s', async (key, document) => {
    const store = new MemoryDocumentStore()
    store.values.set(key, JSON.stringify(document))
    expect(await store.get(key)).toEqual({ kind: 'unreadable' })
  })

  for (const [key, replacement] of [['install', install], ['hosts', hosts], ['sessions.host-a', sessions]] as const) {
    it.each([
      ['unreadable', '{invalid'],
      ['unreadable', '{"schema":1}'],
      ['newer', '{"schema":2,"future":"data"}']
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
