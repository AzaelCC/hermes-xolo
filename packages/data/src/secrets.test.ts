import { describe, expect, it, vi } from 'vitest'
import { MemorySecretStore } from '@xolo/hermes-client/testing'
import {
  authSecretKey,
  headerSecretKey,
  IndexedSecretStore,
  MAX_HEADERS,
  SECRET_HOST_INDEX,
  type DocumentStore,
  type InstallDocument
} from './index'
import { MemoryDocumentStore } from './testing'

const install: InstallDocument = { schema: 1, installId: 'new-install', createdAt: 100 }
const allKeys = (host: string): string[] => [authSecretKey(host),
  ...Array.from({ length: MAX_HEADERS }, (_, slot) => headerSecretKey(host, slot))]

function expectIndexed(values: Map<string, string>): void {
  const ids = JSON.parse(values.get(SECRET_HOST_INDEX) ?? '[]') as string[]
  const indexedKeys = new Set(ids.flatMap(allKeys))
  for (const key of values.keys()) if (key !== SECRET_HOST_INDEX) expect(indexedKeys.has(key), key).toBe(true)
}

/** Fails either before committing a write or after committing it, as a platform adapter might. */
class InterruptibleStore extends MemorySecretStore {
  readonly events: string[] = []
  writes = 0
  failAt = Infinity
  failAfterCommit = false
  inspectWrites = true

  override async get(key: string): Promise<string | null> {
    this.events.push(`get ${key}`)
    return super.get(key)
  }

  override async set(key: string, value: string): Promise<void> {
    this.events.push(`set ${key}`)
    this.mutate(() => { this.values.set(key, value) })
  }

  override async delete(key: string): Promise<void> {
    this.events.push(`delete ${key}`)
    this.mutate(() => { this.values.delete(key) })
  }

  private mutate(operation: () => void): void {
    this.writes += 1
    if (this.writes === this.failAt && !this.failAfterCommit) throw new Error('simulated storage failure')
    operation()
    if (this.inspectWrites) expectIndexed(this.values)
    if (this.writes === this.failAt && this.failAfterCommit) throw new Error('simulated storage failure')
  }
}

function seed(store: MemorySecretStore, hosts: string[]): void {
  store.values.set(SECRET_HOST_INDEX, JSON.stringify(hosts))
  for (const host of hosts) for (const key of allKeys(host)) store.values.set(key, 'test-secret')
}

function fixture(options: { fresh?: boolean; store?: InterruptibleStore; documents?: DocumentStore } = {}) {
  const store = options.store ?? new InterruptibleStore()
  const documents = options.documents ?? new MemoryDocumentStore()
  if (!options.fresh && documents instanceof MemoryDocumentStore) documents.values.set('install', JSON.stringify(install))
  const createInstall = vi.fn(() => install)
  const secrets = new IndexedSecretStore({ store, documents, createInstall })
  return { store, documents, secrets, createInstall }
}

describe('first launch', () => {
  it('deletes auth and all eight slots for every indexed host, then the index, then install', async () => {
    const store = new InterruptibleStore()
    seed(store, ['a', 'b'])
    // Even keys already gone are deleted; document headerNames is not the cleanup authority.
    store.values.delete(headerSecretKey('a', 3))
    const documents = new MemoryDocumentStore()
    const setDocument = vi.spyOn(documents, 'set').mockImplementation(async (key, value) => {
      store.events.push(`document ${key}`)
      expect(store.values.size).toBe(0)
      documents.values.set(key, JSON.stringify(value))
    })
    const { secrets, createInstall } = fixture({ fresh: true, store, documents })
    expect(await secrets.initialize()).toEqual({ kind: 'ok', value: install })
    expect(store.events).toEqual([
      `get ${SECRET_HOST_INDEX}`,
      ...['a', 'b'].flatMap(host => allKeys(host).map(key => `delete ${key}`)),
      `delete ${SECRET_HOST_INDEX}`, 'document install'
    ])
    expect(setDocument).toHaveBeenCalledOnce()
    expect(createInstall).toHaveBeenCalledOnce()
    expect(await documents.get('install')).toEqual({ kind: 'ok', value: install })
  })

  it('writes install on a genuinely fresh store and keeps it on later starts', async () => {
    const { documents, store, secrets, createInstall } = fixture({ fresh: true })
    await secrets.initialize()
    const restarted = new IndexedSecretStore({ store, documents, createInstall })
    await restarted.initialize()
    expect(createInstall).toHaveBeenCalledOnce()
    expect(store.events).toEqual([`get ${SECRET_HOST_INDEX}`, `delete ${SECRET_HOST_INDEX}`])
  })

  it('keeps secrets on a normal start', async () => {
    const { store, secrets, createInstall } = fixture()
    seed(store, ['a'])
    const before = new Map(store.values)
    expect(await secrets.initialize()).toEqual({ kind: 'ok', value: install })
    expect(store.values).toEqual(before)
    expect(store.events).toEqual([])
    expect(createInstall).not.toHaveBeenCalled()
  })

  it.each([
    ['unreadable', 'broken JSON'],
    ['unreadable', '{"schema":1}'],
    ['newer', '{"schema":2,"future":true}']
  ])('changes nothing and blocks secret access for an %s install', async (kind, raw) => {
    const documents = new MemoryDocumentStore()
    documents.values.set('install', raw)
    const { store, secrets, createInstall } = fixture({ documents, fresh: true })
    seed(store, ['a'])
    const before = new Map(store.values)
    expect(await secrets.initialize()).toMatchObject({ kind })
    await expect(secrets.get(authSecretKey('a'))).rejects.toMatchObject({ kind })
    await expect(secrets.set(authSecretKey('b'), 'new')).rejects.toMatchObject({ kind })
    await expect(secrets.delete(authSecretKey('a'))).rejects.toMatchObject({ kind })
    await expect(secrets.removeHost('a')).rejects.toMatchObject({ kind })
    expect(store.values).toEqual(before)
    expect(store.events).toEqual([])
    expect(documents.values.get('install')).toBe(raw)
    expect(createInstall).not.toHaveBeenCalled()
  })

  it('automatically finishes cleanup before a secret is read or written', async () => {
    const { store, documents, secrets } = fixture({ fresh: true })
    seed(store, ['a'])
    expect(await secrets.get(authSecretKey('a'))).toBeNull()
    await secrets.set(authSecretKey('b'), 'new')
    expect(store.values.get(SECRET_HOST_INDEX)).toBe('["b"]')
    expect(store.values.get(authSecretKey('b'))).toBe('new')
    expect(await documents.get('install')).toEqual({ kind: 'ok', value: install })
  })

  it('serializes concurrent initialization and a write across wrapper instances', async () => {
    const { store, documents, secrets, createInstall } = fixture({ fresh: true })
    seed(store, ['a'])
    const other = new IndexedSecretStore({ store, documents, createInstall })
    await Promise.all([secrets.initialize(), other.set(authSecretKey('b'), 'new'), secrets.initialize()])
    expect(store.values.get(authSecretKey('b'))).toBe('new')
    expect(store.values.get(SECRET_HOST_INDEX)).toBe('["b"]')
    expect(createInstall).toHaveBeenCalledOnce()
  })

  it('does not cache an install read failure', async () => {
    const documents = new MemoryDocumentStore()
    const get = vi.spyOn(documents, 'get').mockRejectedValueOnce(new Error('disk unavailable'))
    const { store, secrets } = fixture({ documents, fresh: true })
    seed(store, ['a'])
    await expect(secrets.initialize()).rejects.toMatchObject({ kind: 'storage' })
    expect(store.events).toEqual([])
    expect((await secrets.initialize()).kind).toBe('ok')
    expect(get).toHaveBeenCalledTimes(2)
    expect(store.values.size).toBe(0)
  })

  it.each([false, true])('retries safely if writing install fails (committed: %s)', async committed => {
    const documents = new MemoryDocumentStore()
    const originalSet = documents.set.bind(documents)
    vi.spyOn(documents, 'set').mockImplementationOnce(async (key, value) => {
      if (committed) await originalSet(key, value)
      throw new Error('disk unavailable')
    })
    const { store, secrets } = fixture({ fresh: true, documents })
    seed(store, ['a'])
    await expect(secrets.initialize()).rejects.toMatchObject({ kind: 'storage' })
    expect(store.values.size).toBe(0)
    expect((await secrets.initialize()).kind).toBe('ok')
  })
})

describe('index and queue', () => {
  it('indexes a host before its first secret and retains it after sign-out', async () => {
    const { store, secrets } = fixture()
    await secrets.set(headerSecretKey('a', 7), 'header')
    await secrets.set(authSecretKey('a'), 'token')
    await secrets.delete(authSecretKey('a'))
    expect(store.events.filter(event => !event.startsWith('get '))).toEqual([
      `set ${SECRET_HOST_INDEX}`, `set ${headerSecretKey('a', 7)}`,
      `set ${authSecretKey('a')}`, `delete ${authSecretKey('a')}`
    ])
    expect(store.values.get(SECRET_HOST_INDEX)).toBe('["a"]')
    expect(store.values.get(headerSecretKey('a', 7))).toBe('header')
  })

  it('removes values before removing the host from the index', async () => {
    const { store, secrets } = fixture()
    seed(store, ['a', 'b'])
    await secrets.removeHost('a')
    expect(store.events).toEqual([
      `get ${SECRET_HOST_INDEX}`, ...allKeys('a').map(key => `delete ${key}`), `set ${SECRET_HOST_INDEX}`
    ])
    expect(store.values.get(SECRET_HOST_INDEX)).toBe('["b"]')
    await secrets.removeHost('b')
    await secrets.removeHost('b')
    expect(store.values.size).toBe(0)
  })

  it('does not lose entries during concurrent writes for different hosts and wrappers', async () => {
    const { store, documents, secrets, createInstall } = fixture()
    const other = new IndexedSecretStore({ store, documents, createInstall })
    await Promise.all(Array.from({ length: 32 }, (_, index) =>
      (index % 2 ? secrets : other).set(authSecretKey(`host-${index}`), 'token')))
    expect(JSON.parse(store.values.get(SECRET_HOST_INDEX) ?? '[]')).toEqual(
      Array.from({ length: 32 }, (_, index) => `host-${index}`))
    expectIndexed(store.values)
  })

  it('serializes refresh, sign-out and host removal in invocation order', async () => {
    const { store, secrets } = fixture()
    seed(store, ['a'])
    await Promise.all([
      secrets.set(authSecretKey('a'), 'rotated'),
      secrets.delete(authSecretKey('a')),
      secrets.removeHost('a'),
      secrets.set(headerSecretKey('b', 0), 'header')
    ])
    expect(store.values.has(authSecretKey('a'))).toBe(false)
    expect(store.values.get(SECRET_HOST_INDEX)).toBe('["b"]')
  })

  it('recovers the queue after a rejected write', async () => {
    const { store, secrets } = fixture()
    store.failAt = 2 // The host is indexed, but the secret write fails.
    await expect(secrets.set(authSecretKey('a'), 'failed')).rejects.toMatchObject({ kind: 'storage' })
    await secrets.set(authSecretKey('b'), 'saved')
    expect(JSON.parse(store.values.get(SECRET_HOST_INDEX) ?? '[]')).toEqual(['a', 'b'])
    expect(store.values.get(authSecretKey('b'))).toBe('saved')
  })

  it.each(['broken', '{}', '["valid",42]', '["host.with.dots"]', 'null'])('preserves a broken index: %s', async raw => {
    const { store, secrets, documents, createInstall } = fixture()
    store.values.set(SECRET_HOST_INDEX, raw)
    const before = new Map(store.values)
    await expect(secrets.set(authSecretKey('a'), 'token')).rejects.toMatchObject({ kind: 'unreadableIndex' })
    await expect(secrets.removeHost('a')).rejects.toMatchObject({ kind: 'unreadableIndex' })
    await documents.delete('install')
    const fresh = new IndexedSecretStore({ store, documents, createInstall })
    await expect(fresh.initialize()).rejects.toMatchObject({ kind: 'unreadableIndex' })
    expect(store.values).toEqual(before)
    expect(await documents.get('install')).toEqual({ kind: 'absent' })
  })

  it.each([
    'xolo.hosts', 'other.key', `host.header.a.${MAX_HEADERS}`, 'host.header.a.-1',
    'host.header.a.00', 'host.header.a.01', 'host.header.a.1.0', 'host.header.a.1e0',
    'hermes.auth.', 'hermes.auth.a.b'
  ])(
  'rejects keys cleanup cannot enumerate: %s', async key => {
    const { secrets, store } = fixture()
    await expect(secrets.set(key, 'token')).rejects.toMatchObject({ kind: 'invalidSecretKey' })
    await expect(secrets.get(key)).rejects.toMatchObject({ kind: 'invalidSecretKey' })
    await expect(secrets.delete(key)).rejects.toMatchObject({ kind: 'invalidSecretKey' })
    expect(store.events).toEqual([])
  })

  it('accepts every canonical header slot and removes every accepted key', async () => {
    const { secrets, store } = fixture()
    for (let slot = 0; slot < MAX_HEADERS; slot += 1) {
      const key = headerSecretKey('a', slot)
      await secrets.set(key, `header-${slot}`)
      expect(await secrets.get(key)).toBe(`header-${slot}`)
    }
    await secrets.removeHost('a')
    expect(store.values.size).toBe(0)
  })

  it('validates host ids and all header slot boundaries', () => {
    expect(authSecretKey('uuid-abc_123')).toBe('hermes.auth.uuid-abc_123')
    for (const invalid of ['', 'a.b', 'a/b', 'a b']) {
      expect(() => authSecretKey(invalid)).toThrow()
      expect(() => headerSecretKey(invalid, 0)).toThrow()
    }
    for (const slot of [-1, 0.5, MAX_HEADERS, Infinity, NaN]) expect(() => headerSecretKey('a', slot)).toThrow()
  })

  it('does not expose adapter error contents', async () => {
    const { secrets, store } = fixture()
    const marker = 'SECRET_ERROR_CONTENTS'
    vi.spyOn(store, 'set').mockRejectedValueOnce(new Error(marker))
    const error: unknown = await secrets.set(authSecretKey('a'), marker).catch(reason => reason)
    expect(String(error)).not.toContain(marker)
    expect(JSON.stringify(error)).not.toContain(marker)
  })
})

describe('interruption at every secret write', () => {
  const scenarios: Array<{ name: string; fresh?: boolean; run: (secrets: IndexedSecretStore) => Promise<unknown> }> = [
    { name: 'new hosts and headers', run: async secrets => {
      await secrets.set(authSecretKey('c'), 'token')
      for (let slot = 0; slot < MAX_HEADERS; slot += 1) await secrets.set(headerSecretKey('d', slot), 'header')
    } },
    { name: 'host removal', run: async secrets => {
      await secrets.removeHost('a')
      await secrets.removeHost('b')
    } },
    { name: 'sign-out', run: secrets => secrets.delete(authSecretKey('a')) },
    { name: 'reinstall cleanup', fresh: true, run: secrets => secrets.initialize() }
  ]

  for (const scenario of scenarios) {
    it.each([false, true])(`${scenario.name} preserves the superset at every failure (committed: %s)`, async after => {
      const baseline = fixture({ fresh: scenario.fresh })
      seed(baseline.store, ['a', 'b'])
      await scenario.run(baseline.secrets)
      for (let step = 1; step <= baseline.store.writes; step += 1) {
        const current = fixture({ fresh: scenario.fresh })
        seed(current.store, ['a', 'b'])
        current.store.failAt = step
        current.store.failAfterCommit = after
        await expect(scenario.run(current.secrets)).rejects.toMatchObject({ kind: 'storage' })
        expectIndexed(current.store.values)
        if (scenario.fresh) expect(await current.documents.get('install')).toEqual({ kind: 'absent' })
        // Retry the whole operation: cleanup and removal are idempotent, the queue remains usable.
        await scenario.run(current.secrets)
        expectIndexed(current.store.values)
      }
    })
  }

  it('keeps all entries when one concurrent host write fails', async () => {
    for (let step = 1; step <= 6; step += 1) {
      const { store, secrets } = fixture()
      store.failAt = step
      const results = await Promise.allSettled(['a', 'b', 'c'].map(host => secrets.set(authSecretKey(host), 'token')))
      expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
      expectIndexed(store.values)
      for (const [index, result] of results.entries()) {
        if (result.status === 'fulfilled') expect(store.values.has(authSecretKey(['a', 'b', 'c'][index]!))).toBe(true)
      }
    }
  })
})
