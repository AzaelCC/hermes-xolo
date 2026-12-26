import { describe, expect, it } from 'vitest'
import type { HostId, StoredTranscriptRow } from '@xolo/hermes-client/host'
import { DataError } from './errors'
import type { HostDraft } from './hosts'
import {
  MAX_OFFLINE_COPY_BYTES,
  MAX_OFFLINE_PER_HOST,
  MAX_OFFLINE_ROWS,
  MAX_OFFLINE_TOTAL_BYTES,
  MemoryOfflineTranscriptBackend,
  OfflineTranscriptStore,
  offlineTranscriptBytes,
  type OfflineTranscript,
  type OfflineTranscriptBackend,
  type OfflineTranscriptHosts
} from './offline'
import { createTestAppApi } from './testing'

const HOST: HostId = 'host-a'
const OTHER: HostId = 'host-b'

const row = (role: string, fields: Partial<StoredTranscriptRow> = {}): StoredTranscriptRow =>
  ({ role, row_kind: 'message', ...fields })

const copy = (overrides: Partial<OfflineTranscript> = {}): OfflineTranscript => ({
  schema: 1,
  hostId: HOST,
  sessionId: 's-1',
  title: 'Saved chat',
  savedAt: 10,
  openedAt: 10,
  complete: true,
  firstOrdinal: 0,
  rows: [row('user', { text: 'Hello' }), row('assistant', { text: 'Hi' })],
  ...overrides
})

function hosts(...ids: string[]): OfflineTranscriptHosts {
  const known = new Set(ids.length ? ids : [HOST])
  return {
    has: async id => known.has(id),
    exclusive: async work => work(),
    generation: () => 0
  }
}

function store(backend = new MemoryOfflineTranscriptBackend(), hostIds: string[] = [HOST]) {
  return { backend, store: new OfflineTranscriptStore({ backend, hosts: hosts(...hostIds) }) }
}

async function kindOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(DataError)
  return (error as DataError).kind
}

describe('OfflineTranscriptStore', () => {
  it('stores, lists, touches and deletes copies per host', async () => {
    const { store: cache } = store(new MemoryOfflineTranscriptBackend(), [HOST, OTHER])
    await cache.put(copy({ sessionId: 's-b', savedAt: 20, openedAt: 20 }))
    await cache.put(copy({ sessionId: 's-a', savedAt: 10, openedAt: 10 }))
    await cache.put(copy({ hostId: OTHER, sessionId: 's-c', savedAt: 30, openedAt: 30 }))

    expect(await cache.list(HOST)).toEqual([
      { sessionId: 's-a', savedAt: 10 },
      { sessionId: 's-b', savedAt: 20 }
    ])
    expect(await cache.list(OTHER)).toEqual([{ sessionId: 's-c', savedAt: 30 }])
    expect(await cache.get(HOST, 's-a')).toEqual(copy({ sessionId: 's-a', savedAt: 10, openedAt: 10 }))

    await cache.touch(HOST, 's-a', 99)
    expect(await cache.get(HOST, 's-a')).toMatchObject({ openedAt: 99, savedAt: 10 })
    await cache.touch(HOST, 'absent', 99)

    await cache.delete(HOST, 's-a')
    expect(await cache.get(HOST, 's-a')).toBeUndefined()
    expect(await cache.list(HOST)).toEqual([{ sessionId: 's-b', savedAt: 20 }])

    await cache.deleteHost(HOST)
    expect(await cache.list(HOST)).toEqual([])
    expect(await cache.list(OTHER)).toEqual([{ sessionId: 's-c', savedAt: 30 }])

    await cache.clear()
    expect(await cache.list(OTHER)).toEqual([])
  })

  it('rejects an invalid copy instead of throwing synchronously', async () => {
    const { store: cache } = store()
    const invalid = { ...copy(), title: 7 } as unknown as OfflineTranscript
    const pending = cache.put(invalid)
    expect(pending).toBeInstanceOf(Promise)
    await expect(pending).rejects.toMatchObject({ kind: 'invalidDocument' })
  })

  it('refuses a session id outside 1 to 256 characters on every call', async () => {
    const { store: cache } = store()
    expect(await kindOf(cache.put(copy({ sessionId: '' })))).toBe('invalidDocument')
    expect(await kindOf(cache.put(copy({ sessionId: 'x'.repeat(257) })))).toBe('invalidDocument')
    expect(await kindOf(cache.get(HOST, ''))).toBe('invalidDocument')
    expect(await kindOf(cache.touch(HOST, 'x'.repeat(257), 1))).toBe('invalidDocument')
    expect(await kindOf(cache.delete(HOST, ''))).toBe('invalidDocument')
    await expect(cache.get(HOST, 'x'.repeat(256))).resolves.toBeUndefined()
  })

  it('refuses unknown hosts for every host-scoped call', async () => {
    const { store: cache } = store()
    expect(await kindOf(cache.get('missing', 's-1'))).toBe('unknownHost')
    expect(await kindOf(cache.put(copy({ hostId: 'missing' })))).toBe('unknownHost')
    expect(await kindOf(cache.touch('missing', 's-1', 1))).toBe('unknownHost')
    expect(await kindOf(cache.list('missing'))).toBe('unknownHost')
    expect(await kindOf(cache.delete('missing', 's-1'))).toBe('unknownHost')
  })

  it('keeps a copy already within the row limit complete', async () => {
    const { store: cache } = store()
    const rows = Array.from({ length: MAX_OFFLINE_ROWS }, (_, index) => row('user', { text: `${index}` }))
    const original = copy({ rows, firstOrdinal: -3 })
    await cache.put(original)
    expect(await cache.get(HOST, original.sessionId)).toEqual(original)
  })

  it('cuts a copy over 400 rows at a user row and marks it incomplete', async () => {
    const { store: cache } = store()
    const rows = Array.from({ length: MAX_OFFLINE_ROWS + 1 }, (_, index) =>
      row(index % 2 === 0 ? 'user' : 'assistant', { text: `row ${index}` }))
    const original = copy({ rows, firstOrdinal: 5 })
    await cache.put(original)

    const saved = await cache.get(HOST, original.sessionId)
    expect(saved?.complete).toBe(false)
    expect(saved?.rows.length).toBeLessThanOrEqual(MAX_OFFLINE_ROWS)
    // Dropping row 0 (user) puts row 1 (assistant) first, so the cut moves to row 2 (user).
    expect(saved?.rows[0]).toEqual(rows[2])
    expect(saved?.rows.at(-1)).toEqual(rows.at(-1))
    expect(saved?.rows).toHaveLength(MAX_OFFLINE_ROWS - 1)
    expect(saved?.firstOrdinal).toBe(6)
  })

  it('keeps 400 rows when the start of the newest 400 is already a user row', async () => {
    const { store: cache } = store()
    const rows = [
      row('assistant', { text: 'orphan before the top' }),
      ...Array.from({ length: MAX_OFFLINE_ROWS }, (_, index) => row('user', { text: `${index}` }))
    ]
    await cache.put(copy({ rows, firstOrdinal: 0 }))
    const saved = await cache.get(HOST, 's-1')
    expect(saved?.complete).toBe(false)
    expect(saved?.rows).toEqual(rows.slice(1))
    expect(saved?.firstOrdinal).toBe(0)
  })

  it('cuts a copy over 4 MiB of JSON at a user row and counts UTF-8 bytes', async () => {
    const { store: cache } = store()
    // Each side string is over 4 MiB as UTF-8 (2 bytes per character), under it as JS characters.
    const rows = [
      row('user', { text: 'first' }),
      row('assistant', { text: 'é'.repeat(2_097_000) }),
      row('user', { text: 'second' }),
      row('assistant', { text: 'short reply' })
    ]
    const original = copy({ rows, firstOrdinal: 12 })
    expect(JSON.stringify(original).length).toBeLessThan(MAX_OFFLINE_COPY_BYTES)
    expect(offlineTranscriptBytes(original)).toBeGreaterThan(MAX_OFFLINE_COPY_BYTES)
    await cache.put(original)

    const saved = await cache.get(HOST, original.sessionId)
    expect(saved?.complete).toBe(false)
    expect(offlineTranscriptBytes(saved as OfflineTranscript)).toBeLessThanOrEqual(MAX_OFFLINE_COPY_BYTES)
    expect(saved?.rows).toEqual(rows.slice(2))
    expect(saved?.firstOrdinal).toBe(13)
  })

  it('evicts the oldest openedAt on a host when a 21st copy is saved', async () => {
    const { store: cache } = store()
    for (let index = 1; index <= MAX_OFFLINE_PER_HOST; index += 1) {
      await cache.put(copy({ sessionId: `s-${index}`, openedAt: index, savedAt: index }))
    }
    await cache.put(copy({ sessionId: 's-21', openedAt: 21, savedAt: 21 }))

    const ids = (await cache.list(HOST)).map(entry => entry.sessionId)
    expect(ids).toHaveLength(MAX_OFFLINE_PER_HOST)
    expect(ids).not.toContain('s-1')
    expect(ids).toContain('s-21')
    expect(await cache.get(HOST, 's-1')).toBeUndefined()
  })

  it('never evicts the copy being written, even when its openedAt is the oldest', async () => {
    const { store: cache } = store()
    for (let index = 1; index <= MAX_OFFLINE_PER_HOST; index += 1) {
      await cache.put(copy({ sessionId: `s-${index}`, openedAt: index, savedAt: index }))
    }
    await cache.put(copy({ sessionId: 's-new', openedAt: 0, savedAt: 100 }))

    const ids = (await cache.list(HOST)).map(entry => entry.sessionId)
    expect(ids).toHaveLength(MAX_OFFLINE_PER_HOST)
    expect(ids).toContain('s-new')
    expect(ids).not.toContain('s-1')
  })

  it('replacing a copy keeps the host at 20 without evicting another', async () => {
    const { store: cache } = store()
    for (let index = 1; index <= MAX_OFFLINE_PER_HOST; index += 1) {
      await cache.put(copy({ sessionId: `s-${index}`, openedAt: index, savedAt: index }))
    }
    await cache.put(copy({ sessionId: 's-10', openedAt: 100, savedAt: 200 }))

    const ids = (await cache.list(HOST)).map(entry => entry.sessionId)
    expect(ids).toHaveLength(MAX_OFFLINE_PER_HOST)
    for (let index = 1; index <= MAX_OFFLINE_PER_HOST; index += 1) {
      expect(ids).toContain(`s-${index}`)
    }
    expect(await cache.get(HOST, 's-10')).toMatchObject({ openedAt: 100, savedAt: 200 })
  })

  it('evicts the oldest openedAt across hosts past 256 MiB', async () => {
    const hostIds = ['h-0', 'h-1', 'h-2', 'h-3']
    const { backend, store: cache } = store(new MemoryOfflineTranscriptBackend(), hostIds)
    const text = 'x'.repeat(MAX_OFFLINE_COPY_BYTES - 2_048)
    const big = (hostId: HostId, sessionId: string, openedAt: number): OfflineTranscript =>
      copy({ hostId, sessionId, openedAt, savedAt: openedAt, rows: [row('user', { text })] })

    // 65 copies just under 4 MiB push the total past 256 MiB; none is over the per-host limit.
    for (let index = 1; index <= 65; index += 1) {
      const hostId = hostIds[(index - 1) % hostIds.length] ?? hostIds[0] ?? HOST
      await cache.put(big(hostId, `s-${index}`, index))
    }
    const afterCap = await backend.list()
    expect(afterCap).toHaveLength(64)
    expect(afterCap.reduce((total, entry) => total + entry.bytes, 0)).toBeLessThanOrEqual(MAX_OFFLINE_TOTAL_BYTES)
    expect(afterCap.map(entry => entry.sessionId)).not.toContain('s-1')
    expect(afterCap.map(entry => entry.sessionId)).toContain('s-65')

    // A copy with the oldest openedAt still survives; the next oldest other copy goes instead.
    await cache.put(big('h-0', 's-oldest', 0))
    const afterOldest = await backend.list()
    expect(afterOldest).toHaveLength(64)
    expect(afterOldest.reduce((total, entry) => total + entry.bytes, 0)).toBeLessThanOrEqual(MAX_OFFLINE_TOTAL_BYTES)
    expect(afterOldest.map(entry => entry.sessionId)).toContain('s-oldest')
    expect(afterOldest.map(entry => entry.sessionId)).not.toContain('s-2')
  }, 30_000)

  it('deletes an unparsable copy and answers undefined', async () => {
    const { backend, store: cache } = store()
    await backend.write({
      hostId: HOST, sessionId: 'bad', schema: 1, body: '{not json', openedAt: 1, savedAt: 1
    })
    await backend.commit(HOST, 'bad')

    expect(await cache.get(HOST, 'bad')).toBeUndefined()
    expect(await backend.read(HOST, 'bad')).toBeNull()
    expect(await cache.list(HOST)).toEqual([])
  })

  it('deletes a copy from a newer schema and answers undefined', async () => {
    const { backend, store: cache } = store()
    await backend.write({
      hostId: HOST, sessionId: 'future', schema: 2,
      body: JSON.stringify({ ...copy({ sessionId: 'future' }), schema: 2 }),
      openedAt: 1, savedAt: 1
    })
    await backend.commit(HOST, 'future')

    expect(await cache.get(HOST, 'future')).toBeUndefined()
    expect(await backend.read(HOST, 'future')).toBeNull()
  })

  it('deletes an invalid copy and a copy stored under the wrong key', async () => {
    const { backend, store: cache } = store()
    await backend.write({
      hostId: HOST, sessionId: 'broken', schema: 1,
      body: JSON.stringify({ schema: 1, hostId: HOST }),
      openedAt: 1, savedAt: 1
    })
    await backend.commit(HOST, 'broken')
    expect(await cache.get(HOST, 'broken')).toBeUndefined()
    expect(await backend.read(HOST, 'broken')).toBeNull()

    await backend.write({
      hostId: HOST, sessionId: 'misplaced', schema: 1,
      body: JSON.stringify(copy({ sessionId: 'other' })),
      openedAt: 1, savedAt: 1
    })
    await backend.commit(HOST, 'misplaced')
    expect(await cache.get(HOST, 'misplaced')).toBeUndefined()
    expect(await backend.read(HOST, 'misplaced')).toBeNull()
  })
})

describe('put racing HostRepository.remove', () => {
  it('discards the staged copy and leaves nothing behind', async () => {
    const inner = new MemoryOfflineTranscriptBackend()
    let releaseWrite = () => {}
    let writeStarted = () => {}
    const started = new Promise<void>(resolve => { writeStarted = resolve })
    const gate = new Promise<void>(resolve => { releaseWrite = resolve })
    let commits = 0
    const backend: OfflineTranscriptBackend = {
      read: (hostId, sessionId) => inner.read(hostId, sessionId),
      async write(write) {
        writeStarted()
        await gate
        await inner.write(write)
      },
      async commit(hostId, sessionId) {
        commits += 1
        await inner.commit(hostId, sessionId)
      },
      delete: (hostId, sessionId) => inner.delete(hostId, sessionId),
      list: () => inner.list()
    }
    const fixture = createTestAppApi({ offline: backend })
    const draft: HostDraft = { baseUrl: 'https://hermes.example', allowCleartext: false, headers: [] }
    const hostId = await fixture.api.hosts.add(draft)

    const put = fixture.api.offline.put(copy({ hostId, sessionId: 'racing' }))
    await started
    await fixture.api.hosts.remove(hostId)
    releaseWrite()

    expect(await kindOf(put)).toBe('unknownHost')
    expect(commits).toBe(0)
    expect(await inner.list()).toEqual([])
    expect(await inner.read(hostId, 'racing')).toBeNull()
    // No staged copy was left either; committing it would fail.
    await expect(inner.commit(hostId, 'racing')).rejects.toThrow()
  })
})
