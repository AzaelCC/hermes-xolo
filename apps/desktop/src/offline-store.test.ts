import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_OFFLINE_COPY_BYTES,
  MAX_OFFLINE_ROWS,
  OfflineTranscriptStore,
  type OfflineTranscript,
  type OfflineTranscriptHosts
} from '@xolo/data'
import { serveAppApi, type AppApiHandler } from '@xolo/data/ipc'
import { createTestAppApi } from '@xolo/data/testing'
import type { HostId, StoredTranscriptRow } from '@xolo/hermes-client/host'
import { createDesktopOfflineTranscriptBackend, type OfflineFileOperations } from './offline-store'

const HOST: HostId = 'host-a'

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

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

function hostsFor(...ids: string[]): OfflineTranscriptHosts {
  const known = new Set(ids)
  return {
    has: async id => known.has(id),
    exclusive: async work => work(),
    generation: () => 0
  }
}

function store(backend: ReturnType<typeof createDesktopOfflineTranscriptBackend>, ...hostIds: string[]) {
  return new OfflineTranscriptStore({ backend, hosts: hostsFor(...(hostIds.length ? hostIds : [HOST])) })
}

let directory: string
beforeEach(async () => { directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xolo-offline-desktop-')) })
afterEach(async () => { await fs.rm(directory, { recursive: true, force: true }) })

const hostDirectory = (hostId: HostId = HOST): string => path.join(directory, 'offline', hostId)
const copyFile = (sessionId: string, hostId: HostId = HOST): string =>
  path.join(hostDirectory(hostId), `${sha256(sessionId)}.json`)
const indexPath = (hostId: HostId = HOST): string => path.join(hostDirectory(hostId), 'index.json')

describe('desktop offline transcript backend', () => {
  it('keeps a copy on disk and reads it after a restart', async () => {
    const saved = copy({ sessionId: 's-saved', savedAt: 20, openedAt: 30 })
    await store(createDesktopOfflineTranscriptBackend(directory)).put(saved)

    const body = JSON.stringify(saved)
    expect(await fs.readFile(copyFile('s-saved'), 'utf8')).toBe(body)
    expect(JSON.parse(await fs.readFile(indexPath(), 'utf8'))).toEqual({
      schema: 1,
      copies: [{ sessionId: 's-saved', openedAt: 30, savedAt: 20, bytes: Buffer.byteLength(body) }]
    })

    const restarted = store(createDesktopOfflineTranscriptBackend(directory))
    expect(await restarted.get(HOST, 's-saved')).toEqual(saved)
    expect(await restarted.list(HOST)).toEqual([{ sessionId: 's-saved', savedAt: 20 }])

    await restarted.touch(HOST, 's-saved', 50)
    expect(await store(createDesktopOfflineTranscriptBackend(directory)).get(HOST, 's-saved'))
      .toMatchObject({ openedAt: 50, savedAt: 20 })

    await restarted.delete(HOST, 's-saved')
    expect(await restarted.get(HOST, 's-saved')).toBeUndefined()
    expect(await restarted.list(HOST)).toEqual([])
    await expect(fs.stat(copyFile('s-saved'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('never puts the session id in a file name', async () => {
    const sessionId = 'private session/../with spaces & symbols'
    await store(createDesktopOfflineTranscriptBackend(directory)).put(copy({ sessionId }))

    const names = (await fs.readdir(hostDirectory())).sort()
    expect(names).toEqual(['index.json', `${sha256(sessionId)}.json`].sort())
    for (const name of names) expect(name).not.toContain(sessionId)
    expect(names).not.toContain(sessionId)
  })

  it('leaves the previous copy when a body write is interrupted', async () => {
    const previous = copy({ title: 'Old', savedAt: 10, openedAt: 10 })
    await store(createDesktopOfflineTranscriptBackend(directory)).put(previous)
    const originalCopy = await fs.readFile(copyFile(previous.sessionId), 'utf8')
    const originalIndex = await fs.readFile(indexPath(), 'utf8')

    const files: OfflineFileOperations = {
      ...fs,
      writeFile: async (file, data, options) => {
        await fs.writeFile(file, String(data).slice(0, 12), options)
        throw new Error('Interrupted')
      }
    }
    const failing = store(createDesktopOfflineTranscriptBackend(directory, files))
    await expect(failing.put(copy({ title: 'New', savedAt: 20, openedAt: 20 })))
      .rejects.toMatchObject({ kind: 'storage' })

    expect(await fs.readFile(copyFile(previous.sessionId), 'utf8')).toBe(originalCopy)
    expect(await fs.readFile(indexPath(), 'utf8')).toBe(originalIndex)
    expect((await fs.readdir(hostDirectory())).sort())
      .toEqual(['index.json', `${sha256(previous.sessionId)}.json`].sort())
    const restarted = store(createDesktopOfflineTranscriptBackend(directory))
    expect(await restarted.get(HOST, previous.sessionId)).toEqual(previous)
  })

  it('leaves the previous copy when publishing a staged copy fails', async () => {
    const previous = copy({ title: 'Old', savedAt: 10, openedAt: 10 })
    await store(createDesktopOfflineTranscriptBackend(directory)).put(previous)
    const originalCopy = await fs.readFile(copyFile(previous.sessionId), 'utf8')

    const rename = vi.fn<typeof fs.rename>().mockImplementation(async (from, to) => {
      if (String(from).endsWith('.tmp') && String(to).endsWith('.json')) throw new Error('Rename failed')
      await fs.rename(from, to)
    })
    const failing = store(createDesktopOfflineTranscriptBackend(directory, { ...fs, rename }))
    await expect(failing.put(copy({ title: 'New', savedAt: 20, openedAt: 20 })))
      .rejects.toMatchObject({ kind: 'storage' })

    expect(await fs.readFile(copyFile(previous.sessionId), 'utf8')).toBe(originalCopy)
    expect((await fs.readdir(hostDirectory())).sort())
      .toEqual(['index.json', `${sha256(previous.sessionId)}.json`].sort())
    expect(await store(createDesktopOfflineTranscriptBackend(directory)).get(HOST, previous.sessionId))
      .toEqual(previous)
  })

  it('restores the previous copy when the index cannot be written', async () => {
    const previous = copy({ title: 'Old', savedAt: 10, openedAt: 10 })
    await store(createDesktopOfflineTranscriptBackend(directory)).put(previous)
    const originalCopy = await fs.readFile(copyFile(previous.sessionId), 'utf8')
    const originalIndex = await fs.readFile(indexPath(), 'utf8')

    const rename = vi.fn<typeof fs.rename>().mockImplementation(async (from, to) => {
      if (String(to) === indexPath() && String(from).includes('index.json.')) throw new Error('Index rename failed')
      await fs.rename(from, to)
    })
    const failing = store(createDesktopOfflineTranscriptBackend(directory, { ...fs, rename }))
    await expect(failing.put(copy({ title: 'New', savedAt: 20, openedAt: 20 })))
      .rejects.toMatchObject({ kind: 'storage' })

    expect(await fs.readFile(copyFile(previous.sessionId), 'utf8')).toBe(originalCopy)
    expect(await fs.readFile(indexPath(), 'utf8')).toBe(originalIndex)
    expect((await fs.readdir(hostDirectory())).sort())
      .toEqual(['index.json', `${sha256(previous.sessionId)}.json`].sort())
    expect(await store(createDesktopOfflineTranscriptBackend(directory)).get(HOST, previous.sessionId))
      .toEqual(previous)
  })

  it('rebuilds a damaged index from the copy files and repairs the index', async () => {
    const first = copy({ sessionId: 's-a', savedAt: 10, openedAt: 11 })
    const second = copy({ sessionId: 's-b', savedAt: 20, openedAt: 22 })
    const writer = store(createDesktopOfflineTranscriptBackend(directory))
    await writer.put(first)
    await writer.put(second)
    await fs.writeFile(indexPath(), '{broken')

    const restarted = store(createDesktopOfflineTranscriptBackend(directory))
    expect(await restarted.list(HOST)).toEqual([
      { sessionId: 's-a', savedAt: 10 },
      { sessionId: 's-b', savedAt: 20 }
    ])
    expect(JSON.parse(await fs.readFile(indexPath(), 'utf8'))).toEqual({
      schema: 1,
      copies: [
        { sessionId: 's-a', openedAt: 11, savedAt: 10, bytes: Buffer.byteLength(JSON.stringify(first)) },
        { sessionId: 's-b', openedAt: 22, savedAt: 20, bytes: Buffer.byteLength(JSON.stringify(second)) }
      ]
    })
    expect(await restarted.get(HOST, 's-a')).toEqual(first)
    expect(await restarted.get(HOST, 's-b')).toEqual(second)
  })

  it('deletes one copy without reading the remaining copy bodies', async () => {
    const first = copy({ sessionId: 's-a', savedAt: 10, openedAt: 11 })
    const second = copy({ sessionId: 's-b', savedAt: 20, openedAt: 22 })
    const writer = store(createDesktopOfflineTranscriptBackend(directory))
    await writer.put(first)
    await writer.put(second)

    const reads: string[] = []
    function trackingReadFile(file: string): Promise<Buffer>
    function trackingReadFile(file: string, encoding: 'utf8'): Promise<string>
    function trackingReadFile(file: string, encoding?: 'utf8'): Promise<Buffer | string> {
      reads.push(file)
      return encoding === undefined ? fs.readFile(file) : fs.readFile(file, encoding)
    }
    const backend = createDesktopOfflineTranscriptBackend(directory, { ...fs, readFile: trackingReadFile })
    const cache = store(backend)
    await cache.delete(HOST, 's-a')

    expect(reads.filter(file => file.endsWith('.json') && !file.endsWith('index.json'))).toEqual([])
    expect(reads.some(file => file.endsWith('index.json'))).toBe(true)
    expect(await cache.list(HOST)).toEqual([{ sessionId: 's-b', savedAt: 20 }])
    expect(await cache.get(HOST, 's-b')).toEqual(second)
  })

  it('recovers an interrupted commit from its backup and drops orphaned temporary files', async () => {
    const previous = copy({ sessionId: 's-recovered', title: 'Old', savedAt: 10, openedAt: 10 })
    await store(createDesktopOfflineTranscriptBackend(directory)).put(previous)
    const hash = sha256(previous.sessionId)
    const final = copyFile(previous.sessionId)
    const backup = path.join(hostDirectory(), `${hash}.bak`)
    const orphan = path.join(hostDirectory(), `${hash}.5678.tmp`)
    await fs.rename(final, backup)
    await fs.writeFile(orphan, 'partial')

    const restarted = store(createDesktopOfflineTranscriptBackend(directory))
    expect(await restarted.get(HOST, previous.sessionId)).toEqual(previous)
    expect((await fs.readdir(hostDirectory())).sort())
      .toEqual(['index.json', `${hash}.json`].sort())

    // A crash after the new copy was published but before the index was rewritten: the old
    // backup is still beside it, so the next access drops the backup and rebuilds from the copy.
    const next = copy({ sessionId: previous.sessionId, title: 'New', savedAt: 20, openedAt: 20 })
    await fs.rename(final, backup)
    await fs.writeFile(final, JSON.stringify(next))
    const afterPublish = store(createDesktopOfflineTranscriptBackend(directory))
    expect(await afterPublish.list(HOST)).toEqual([{ sessionId: previous.sessionId, savedAt: 20 }])
    expect(await afterPublish.get(HOST, previous.sessionId)).toEqual(next)
    expect((await fs.readdir(hostDirectory())).sort())
      .toEqual(['index.json', `${hash}.json`].sort())
  })

  it('rebuilds an index that disagrees with the files and drops unreadable copies', async () => {
    const saved = copy({ sessionId: 's-a', savedAt: 10, openedAt: 11 })
    const writer = store(createDesktopOfflineTranscriptBackend(directory))
    await writer.put(saved)
    // A stale index that only knows another copy, plus a copy file that does not decode.
    await fs.writeFile(indexPath(), JSON.stringify({
      schema: 1,
      copies: [{ sessionId: 'gone', openedAt: 1, savedAt: 1, bytes: 10 }]
    }))
    const broken = path.join(hostDirectory(), `${sha256('broken')}.json`)
    await fs.writeFile(broken, '{"schema":1,"hostId":"host-a"}')

    const restarted = createDesktopOfflineTranscriptBackend(directory)
    expect(await restarted.list()).toEqual([{
      hostId: HOST,
      sessionId: 's-a',
      openedAt: 11,
      savedAt: 10,
      bytes: Buffer.byteLength(JSON.stringify(saved))
    }])
    await expect(fs.stat(broken)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('main offline IPC checks', () => {
  function mainFixture() {
    const backend = createDesktopOfflineTranscriptBackend(directory)
    const fixture = createTestAppApi({ offline: backend })
    let handler: AppApiHandler | undefined
    serveAppApi(registered => { handler = registered }, fixture.api, { change: () => {}, authState: () => {} })
    if (!handler) throw new Error('serveAppApi did not register a handler')
    const call = (method: unknown, args: unknown[]) => handler!(method, args)
    return { backend, fixture, call }
  }

  it('refuses calls that fail design 0004 §13 before touching desktop storage', async () => {
    const { backend, fixture, call } = mainFixture()
    const id = await fixture.api.hosts.add({ baseUrl: 'https://hermes.example', allowCleartext: false, headers: [] })
    const write = vi.spyOn(backend, 'write')
    const commit = vi.spyOn(backend, 'commit')
    const del = vi.spyOn(backend, 'delete')
    const read = vi.spyOn(backend, 'read')
    const list = vi.spyOn(backend, 'list')

    const tooManyRows = copy({
      hostId: id,
      rows: Array.from({ length: MAX_OFFLINE_ROWS + 1 }, (_, index) => row('user', { text: `${index}` }))
    })
    const tooLarge = copy({
      hostId: id,
      rows: [row('user', { text: 'x'.repeat(MAX_OFFLINE_COPY_BYTES) })]
    })

    const cases: Array<[unknown, unknown[], { kind: string }]> = [
      ['offline.put', [tooManyRows], { kind: 'invalidDocument' }],
      ['offline.put', [tooLarge], { kind: 'invalidDocument' }],
      ['offline.put', [{ ...copy({ hostId: id }), rows: ['not an object'] }], { kind: 'invalidDocument' }],
      ['offline.put', [{ ...copy({ hostId: id }), title: 7 }], { kind: 'invalidDocument' }],
      ['offline.put', [copy({ hostId: id, sessionId: '' })], { kind: 'ipc' }],
      ['offline.get', [id, ''], { kind: 'ipc' }],
      ['offline.get', [id, 'x'.repeat(257)], { kind: 'ipc' }],
      ['offline.touch', [id, 's-1', -1], { kind: 'ipc' }],
      ['offline.delete', [id, ''], { kind: 'ipc' }],
      ['offline.get', [id], { kind: 'ipc' }],
      ['offline.get', ['missing', 's-1'], { kind: 'unknownHost' }],
      ['offline.put', [copy({ hostId: 'missing' })], { kind: 'unknownHost' }],
      ['offline.touch', ['missing', 's-1', 1], { kind: 'unknownHost' }],
      ['offline.list', ['missing'], { kind: 'unknownHost' }],
      ['offline.delete', ['missing', 's-1'], { kind: 'unknownHost' }]
    ]
    for (const [method, args, error] of cases) {
      expect(await call(method, args)).toEqual({ ok: false, error })
    }
    expect(write).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
    expect(await fs.readdir(directory)).toEqual([])
  })

  it('serves a valid copy through main into the desktop backend', async () => {
    const { fixture, call } = mainFixture()
    const id = await fixture.api.hosts.add({ baseUrl: 'https://hermes.example', allowCleartext: false, headers: [] })
    const saved = copy({ hostId: id, sessionId: 'through-main' })

    expect(await call('offline.put', [saved])).toMatchObject({ ok: true })
    expect(await store(createDesktopOfflineTranscriptBackend(directory), id).get(id, saved.sessionId))
      .toEqual(saved)
  })
})
