// Design 0004 §9.6 and ADR 0013: desktop keeps offline transcript copies in a cache store of
// their own, one atomically written JSON file per copy under userData/offline/<hostId>/, beside
// a small index per host that can always be rebuilt from the copies.
import { createHash, randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import {
  DataError,
  validateOfflineTranscript,
  type OfflineTranscript,
  type OfflineTranscriptBackend,
  type OfflineTranscriptSummary,
  type OfflineTranscriptWrite
} from '@xolo/data'
import type { HostId } from '@xolo/hermes-client/host'
import { SerialQueue, writeFileAtomically, type FileOperations } from './json-file'

export type OfflineFileOperations = FileOperations & {
  readdir(path: string): Promise<string[]>
  readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
}

interface IndexCopy {
  sessionId: string
  openedAt: number
  savedAt: number
  bytes: number
}

interface StagedCopy {
  hash: string
  path: string
  openedAt: number
  savedAt: number
  bytes: number
}

const SAFE_HOST_ID = /^[A-Za-z0-9_-]+$/
const COPY_FILE = /^([0-9a-f]{64})\.json$/
const BACKUP_FILE = /^([0-9a-f]{64})\.[0-9a-f-]+\.bak$/
const TEMP_FILE = /^(?:[0-9a-f]{64}|index\.json)\.[0-9a-f-]+\.tmp$/
const MAX_SESSION_ID_CHARS = 256

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

const keyOf = (hostId: HostId, sessionId: string): string => JSON.stringify([hostId, sessionId])

const fileHash = (sessionId: string): string =>
  createHash('sha256').update(sessionId, 'utf8').digest('hex')

const sortBySession = (a: IndexCopy, b: IndexCopy): number =>
  a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0

function parseIndex(raw: string): IndexCopy[] | undefined {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (!isRecord(value) || value.schema !== 1 || !Array.isArray(value.copies)) return undefined
  const seen = new Set<string>()
  const copies: IndexCopy[] = []
  for (const item of value.copies) {
    if (!isRecord(item) || typeof item.sessionId !== 'string' || item.sessionId.length < 1 ||
        item.sessionId.length > MAX_SESSION_ID_CHARS ||
        typeof item.openedAt !== 'number' || !isTimestamp(item.openedAt) ||
        typeof item.savedAt !== 'number' || !isTimestamp(item.savedAt) ||
        typeof item.bytes !== 'number' || !Number.isSafeInteger(item.bytes) || item.bytes < 0 ||
        seen.has(item.sessionId)) {
      return undefined
    }
    seen.add(item.sessionId)
    copies.push({
      sessionId: item.sessionId,
      openedAt: item.openedAt,
      savedAt: item.savedAt,
      bytes: item.bytes
    })
  }
  return copies
}

/**
 * File-backed OfflineTranscriptBackend for Electron main. `write` stages the body in a private
 * temporary file beside the copy; `commit` replaces the copy atomically and then updates the
 * host's index, restoring the previous copy if the index cannot be written. Orphaned backups from
 * an interrupted commit are recovered on the next access, and a damaged or missing index is
 * rebuilt by reading the copy files.
 */
export class DesktopOfflineTranscriptBackend implements OfflineTranscriptBackend {
  readonly #root: string
  readonly #files: OfflineFileOperations
  readonly #queue = new SerialQueue()
  readonly #staged = new Map<string, StagedCopy>()

  constructor(userData: string, files: OfflineFileOperations = fs) {
    this.#root = path.join(userData, 'offline')
    this.#files = files
  }

  read(hostId: HostId, sessionId: string): Promise<string | null> {
    return this.#run(async () => {
      await this.#loadHost(hostId)
      const file = path.join(this.#hostDirectory(hostId), `${fileHash(sessionId)}.json`)
      try {
        return await this.#files.readFile(file, 'utf8')
      } catch (error) {
        if (isMissing(error)) return null
        throw new DataError('storage')
      }
    })
  }

  write(copy: OfflineTranscriptWrite): Promise<void> {
    return this.#run(async () => {
      const directory = this.#hostDirectory(copy.hostId)
      const hash = fileHash(copy.sessionId)
      const temporary = path.join(directory, `${hash}.${randomUUID()}.tmp`)
      const bytes = Buffer.byteLength(copy.body, 'utf8')
      try {
        await this.#files.mkdir(directory, { recursive: true })
        await this.#files.writeFile(temporary, copy.body, { mode: 0o600, flag: 'wx' })
      } catch {
        await this.#files.unlink(temporary).catch(() => undefined)
        throw new DataError('storage')
      }
      const key = keyOf(copy.hostId, copy.sessionId)
      const previous = this.#staged.get(key)
      this.#staged.set(key, {
        hash,
        path: temporary,
        openedAt: copy.openedAt,
        savedAt: copy.savedAt,
        bytes
      })
      if (previous) await this.#files.unlink(previous.path).catch(() => undefined)
    })
  }

  commit(hostId: HostId, sessionId: string): Promise<void> {
    return this.#run(async () => {
      const key = keyOf(hostId, sessionId)
      const staged = this.#staged.get(key)
      if (!staged) throw new DataError('storage')
      try {
        const directory = this.#hostDirectory(hostId)
        const final = path.join(directory, `${staged.hash}.json`)
        const backup = path.join(directory, `${staged.hash}.${randomUUID()}.bak`)
        const entries = await this.#loadHost(hostId)
        let backedUp = false
        try {
          await this.#files.rename(final, backup)
          backedUp = true
        } catch (error) {
          if (!isMissing(error)) throw new DataError('storage')
        }
        try {
          await this.#files.rename(staged.path, final)
        } catch {
          if (backedUp) await this.#files.rename(backup, final).catch(() => undefined)
          throw new DataError('storage')
        }
        const next = [
          ...entries.filter(entry => entry.sessionId !== sessionId),
          {
            sessionId,
            openedAt: staged.openedAt,
            savedAt: staged.savedAt,
            bytes: staged.bytes
          }
        ].sort(sortBySession)
        try {
          await this.#writeIndex(directory, next)
        } catch (error) {
          if (backedUp) await this.#files.rename(backup, final).catch(() => undefined)
          else await this.#files.unlink(final).catch(() => undefined)
          throw error
        }
        this.#staged.delete(key)
        if (backedUp) await this.#files.unlink(backup).catch(() => undefined)
      } catch (error) {
        this.#staged.delete(key)
        await this.#files.unlink(staged.path).catch(() => undefined)
        throw error
      }
    })
  }

  delete(hostId: HostId, sessionId: string): Promise<void> {
    return this.#run(async () => {
      const directory = this.#hostDirectory(hostId)
      const hash = fileHash(sessionId)
      const key = keyOf(hostId, sessionId)
      const staged = this.#staged.get(key)
      this.#staged.delete(key)
      if (staged) await this.#files.unlink(staged.path).catch(() => undefined)

      let names: string[]
      try {
        names = await this.#files.readdir(directory)
      } catch (error) {
        if (isMissing(error)) return
        throw new DataError('storage')
      }
      const copy = `${hash}.json`
      for (const name of names) {
        const stagedForCopy = name.startsWith(`${hash}.`) && (name.endsWith('.tmp') || name.endsWith('.bak'))
        if (name === copy || stagedForCopy) await this.#remove(path.join(directory, name))
      }
      await this.#loadHost(hostId)
    })
  }

  list(): Promise<OfflineTranscriptSummary[]> {
    return this.#run(async () => {
      let entries: Dirent[]
      try {
        entries = await this.#files.readdir(this.#root, { withFileTypes: true })
      } catch (error) {
        if (isMissing(error)) return []
        throw new DataError('storage')
      }
      const summaries: OfflineTranscriptSummary[] = []
      const directories = entries
        .filter(entry => entry.isDirectory() && SAFE_HOST_ID.test(entry.name))
        .map(entry => entry.name)
        .sort()
      for (const name of directories) {
        const hostId = name as HostId
        for (const entry of await this.#loadHost(hostId)) summaries.push({ hostId, ...entry })
      }
      return summaries
    })
  }

  #hostDirectory(hostId: HostId): string {
    if (!SAFE_HOST_ID.test(hostId)) throw new DataError('unknownHost')
    return path.join(this.#root, hostId)
  }

  #run<T>(work: () => Promise<T>): Promise<T> {
    return this.#queue.run(async () => {
      try {
        return await work()
      } catch (error) {
        throw error instanceof DataError ? error : new DataError('storage')
      }
    })
  }

  async #remove(file: string): Promise<void> {
    try {
      await this.#files.unlink(file)
    } catch (error) {
      if (!isMissing(error)) throw new DataError('storage')
    }
  }

  async #writeIndex(directory: string, entries: IndexCopy[]): Promise<void> {
    await writeFileAtomically(
      path.join(directory, 'index.json'),
      JSON.stringify({ schema: 1, copies: entries }),
      this.#files
    )
  }

  /**
   * Reads a host's index, recovering an interrupted commit first. A missing, unreadable or
   * disagreeing index is rebuilt from the copy files; copies that cannot be decoded are deleted.
   */
  async #loadHost(hostId: HostId): Promise<IndexCopy[]> {
    const directory = this.#hostDirectory(hostId)
    let names: string[]
    try {
      names = await this.#files.readdir(directory)
    } catch (error) {
      if (isMissing(error)) return []
      throw new DataError('storage')
    }

    let dirty = false
    const backups = new Map<string, string[]>()
    for (const name of names) {
      const match = BACKUP_FILE.exec(name)
      if (!match?.[1]) continue
      const list = backups.get(match[1]) ?? []
      list.push(name)
      backups.set(match[1], list)
    }
    for (const [hash, files] of backups) {
      dirty = true
      const final = path.join(directory, `${hash}.json`)
      if (!names.includes(`${hash}.json`) && files[0]) {
        const [restore, ...rest] = files.sort()
        if (!restore) continue
        try {
          await this.#files.rename(path.join(directory, restore), final)
        } catch {
          throw new DataError('storage')
        }
        for (const other of rest) await this.#files.unlink(path.join(directory, other)).catch(() => undefined)
      } else {
        for (const backup of files) await this.#files.unlink(path.join(directory, backup)).catch(() => undefined)
      }
    }
    const tracked = new Set([...this.#staged.values()].map(staged => path.basename(staged.path)))
    for (const name of names) {
      if (TEMP_FILE.test(name) && !tracked.has(name)) {
        await this.#files.unlink(path.join(directory, name)).catch(() => undefined)
      }
    }
    if (dirty) {
      try {
        names = await this.#files.readdir(directory)
      } catch (error) {
        if (isMissing(error)) return []
        throw new DataError('storage')
      }
    }

    const actual = new Map<string, string>()
    for (const name of names) {
      const match = COPY_FILE.exec(name)
      if (match?.[1]) actual.set(match[1], name)
    }

    if (!dirty) {
      let raw: Buffer | null
      try {
        raw = await this.#files.readFile(path.join(directory, 'index.json'))
      } catch (error) {
        if (isMissing(error)) raw = null
        else throw new DataError('storage')
      }
      if (raw !== null) {
        const entries = parseIndex(raw.toString('utf8'))
        if (entries) {
          const expected = new Set(entries.map(entry => fileHash(entry.sessionId)))
          if (expected.size === actual.size && [...expected].every(hash => actual.has(hash))) return entries
        }
      } else if (actual.size === 0) {
        return []
      }
    }

    const entries: IndexCopy[] = []
    const sorted = [...actual].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    for (const [hash, name] of sorted) {
      const file = path.join(directory, name)
      let raw: Buffer
      try {
        raw = await this.#files.readFile(file)
      } catch (error) {
        if (isMissing(error)) continue
        throw new DataError('storage')
      }
      let copy: OfflineTranscript | undefined
      try {
        copy = validateOfflineTranscript(JSON.parse(raw.toString('utf8')))
      } catch {
        copy = undefined
      }
      if (!copy || copy.hostId !== hostId || fileHash(copy.sessionId) !== hash) {
        await this.#remove(file)
        continue
      }
      entries.push({
        sessionId: copy.sessionId,
        openedAt: copy.openedAt,
        savedAt: copy.savedAt,
        bytes: raw.length
      })
    }
    entries.sort(sortBySession)
    await this.#writeIndex(directory, entries)
    return entries
  }
}

/** Construct once in main with app.getPath('userData'); never expose this store to the renderer. */
export function createDesktopOfflineTranscriptBackend(
  userData: string,
  files?: OfflineFileOperations
): DesktopOfflineTranscriptBackend {
  return new DesktopOfflineTranscriptBackend(userData, files)
}
