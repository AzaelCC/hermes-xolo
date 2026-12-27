// The mobile backend is tested over Node's built-in SQLite engine as a stand-in for expo-sqlite,
// so the real schema, upsert and file persistence are exercised off device.
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  OfflineTranscriptStore,
  type OfflineTranscriptBackend,
  type OfflineTranscriptHosts
} from '@xolo/data'
import { describeOfflineTranscriptBackendContract, offlineCopy } from '@xolo/data/testing'
import type { HostId } from '@xolo/hermes-client/host'
import {
  createMobileOfflineTranscriptBackend,
  OFFLINE_TRANSCRIPTS_DATABASE,
  type OfflineDatabase,
  type OfflineDatabaseValue,
  type OpenOfflineDatabase
} from './offline-store'

const HOST: HostId = 'host-a'

interface StandInDatabase extends OfflineDatabase {
  close(): void
}

const opened: StandInDatabase[] = []
const directories: string[] = []

function standInOpener(failRun?: (source: string) => boolean): OpenOfflineDatabase {
  return async (name, directory) => {
    await fs.mkdir(directory, { recursive: true })
    const database = new DatabaseSync(path.join(directory, name))
    const standIn: StandInDatabase = {
      async execAsync(source: string) {
        database.exec(source)
      },
      async runAsync(source: string, params: OfflineDatabaseValue[]) {
        if (failRun?.(source)) throw new Error('disk full')
        database.prepare(source).run(...params)
      },
      async getFirstAsync<T>(source: string, params: OfflineDatabaseValue[]): Promise<T | null> {
        const row = database.prepare(source).get(...params)
        return row === undefined ? null : row as unknown as T
      },
      async getAllAsync<T>(source: string, params: OfflineDatabaseValue[]): Promise<T[]> {
        return database.prepare(source).all(...params) as unknown as T[]
      },
      close() {
        database.close()
      }
    }
    opened.push(standIn)
    return standIn
  }
}

async function tempDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xolo-offline-mobile-'))
  directories.push(directory)
  return directory
}

function backendFor(directory: string, failRun?: (source: string) => boolean) {
  return createMobileOfflineTranscriptBackend(standInOpener(failRun), directory)
}

function hostsFor(...ids: string[]): OfflineTranscriptHosts {
  const known = new Set(ids.length ? ids : [HOST])
  return {
    has: async id => known.has(id),
    exclusive: async work => work(),
    generation: () => 0
  }
}

function store(backend: OfflineTranscriptBackend, ...ids: string[]) {
  return new OfflineTranscriptStore({ backend, hosts: hostsFor(...ids) })
}

function closeOpened(): void {
  for (const database of opened.splice(0)) database.close()
}

afterEach(async () => {
  closeOpened()
  for (const directory of directories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

describeOfflineTranscriptBackendContract('MobileOfflineTranscriptBackend over SQLite', {
  createBackend: async () => backendFor(await tempDirectory()),
  capTimeoutMs: 60_000
})

describe('mobile offline transcript database', () => {
  it('opens offline-transcripts.db in the cache directory with the copies table', async () => {
    const directory = await tempDirectory()
    const names: string[] = []
    const directoriesOpened: string[] = []
    const backend = createMobileOfflineTranscriptBackend(async (name, openedIn) => {
      names.push(name)
      directoriesOpened.push(openedIn)
      return standInOpener()(name, openedIn)
    }, directory)

    expect(await backend.list()).toEqual([])
    expect(OFFLINE_TRANSCRIPTS_DATABASE).toBe('offline-transcripts.db')
    expect(names).toEqual(['offline-transcripts.db'])
    expect(directoriesOpened).toEqual([directory])

    const inspector = new DatabaseSync(path.join(directory, 'offline-transcripts.db'))
    const tables = inspector.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all()
    expect(tables.map(row => row.name)).toEqual(['copies'])
    const columns = inspector.prepare('PRAGMA table_info(copies)').all().map(row => row.name)
    expect(columns).toEqual(['host_id', 'session_id', 'opened_at', 'saved_at', 'schema', 'body'])
    inspector.close()
  })

  it('keeps a copy in the cache database across a restart', async () => {
    const directory = await tempDirectory()
    const saved = offlineCopy({ sessionId: 's-saved', savedAt: 20, openedAt: 30 })
    await store(backendFor(directory)).put(saved)
    closeOpened()

    const restarted = store(backendFor(directory))
    expect(await restarted.get(HOST, 's-saved')).toEqual(saved)
    expect(await restarted.list(HOST)).toEqual([{ sessionId: 's-saved', savedAt: 20 }])
    await restarted.touch(HOST, 's-saved', 50)
    closeOpened()

    expect(await store(backendFor(directory)).get(HOST, 's-saved')).toMatchObject({ openedAt: 50, savedAt: 20 })
    closeOpened()
    const afterDelete = store(backendFor(directory))
    await afterDelete.delete(HOST, 's-saved')
    expect(await afterDelete.get(HOST, 's-saved')).toBeUndefined()
  })

  it('leaves the previous copy when committing a new one fails', async () => {
    const directory = await tempDirectory()
    const previous = offlineCopy({ title: 'Old', savedAt: 10, openedAt: 10 })
    await store(backendFor(directory)).put(previous)
    closeOpened()

    const failing = store(backendFor(directory, source => source.includes('INSERT INTO copies')))
    await expect(failing.put(offlineCopy({ title: 'New', savedAt: 20, openedAt: 20 })))
      .rejects.toMatchObject({ kind: 'storage' })
    closeOpened()

    const restarted = store(backendFor(directory))
    expect(await restarted.get(HOST, previous.sessionId)).toEqual(previous)
    expect(await restarted.list(HOST)).toEqual([{ sessionId: previous.sessionId, savedAt: 10 }])
  })

  it('treats a cleared cache directory as empty instead of an error', async () => {
    const directory = await tempDirectory()
    await store(backendFor(directory)).put(offlineCopy())
    closeOpened()
    await fs.rm(directory, { recursive: true, force: true })

    const empty = store(backendFor(directory))
    expect(await empty.list(HOST)).toEqual([])
    expect(await empty.get(HOST, 's-1')).toBeUndefined()
    await empty.put(offlineCopy({ sessionId: 's-new', savedAt: 40, openedAt: 40 }))
    expect(await empty.list(HOST)).toEqual([{ sessionId: 's-new', savedAt: 40 }])
    expect(await fs.readdir(directory)).toContain('offline-transcripts.db')
  })
})
