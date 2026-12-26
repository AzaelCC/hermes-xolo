// Design 0004 §9 and ADR 0013: offline transcripts in a cache store of their own.
import type { HostId, StoredTranscriptRow } from '@xolo/hermes-client/host'
import { isSessionId } from './drafts'
import { DataError } from './errors'
import { serialize } from './queue'
import { isRecord, versionOf } from './schema'
import { isHostId } from './secrets'

export const MAX_OFFLINE_ROWS = 400
export const MAX_OFFLINE_COPY_BYTES = 4 * 1024 * 1024
export const MAX_OFFLINE_PER_HOST = 20
export const MAX_OFFLINE_TOTAL_BYTES = 256 * 1024 * 1024

export interface OfflineTranscript {
  schema: 1
  hostId: HostId
  sessionId: string
  title: string
  savedAt: number
  openedAt: number
  complete: boolean
  firstOrdinal: number
  rows: StoredTranscriptRow[]
}

/** One copy being staged by the backend before commit replaces the current copy. */
export interface OfflineTranscriptWrite {
  hostId: HostId
  sessionId: string
  schema: number
  body: string
  openedAt: number
  savedAt: number
}

/** What the store needs from the platform's storage to enforce its limits. */
export interface OfflineTranscriptSummary {
  hostId: HostId
  sessionId: string
  openedAt: number
  savedAt: number
  bytes: number
}

/**
 * Platform storage for offline copies. `write` stages a copy off the hosts queue; `commit` atomically
 * replaces the current copy with the staged one (and must leave the previous copy intact and discard
 * the stage if it fails); `delete` removes both the current and any staged copy for the key. `list`
 * reports every current copy's metadata without reading its body.
 */
export interface OfflineTranscriptBackend {
  read(hostId: HostId, sessionId: string): Promise<string | null>
  write(copy: OfflineTranscriptWrite): Promise<void>
  commit(hostId: HostId, sessionId: string): Promise<void>
  delete(hostId: HostId, sessionId: string): Promise<void>
  list(): Promise<OfflineTranscriptSummary[]>
}

/** The hosts store's queue and existence check, satisfied by `DocumentHostRepository`. */
export interface OfflineTranscriptHosts {
  has(id: HostId): Promise<boolean>
  exclusive<T>(work: () => Promise<T>): Promise<T>
  /** Changes when the host's local copies are cleared; omitted means a single generation. */
  generation?(id: HostId): number
}

export interface OfflineTranscriptStoreOptions {
  backend: OfflineTranscriptBackend
  hosts: OfflineTranscriptHosts
}

/** UTF-8 bytes, without relying on platform globals inside the package. */
function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        index += 1
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

const isTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

/** Host rows are kept opaque; the transcript model validates their fields when it draws them. */
const isStoredRow = (value: unknown): value is StoredTranscriptRow => isRecord(value)

/** Checks a copy's shape (not its row and byte limits) and keeps only its own fields. */
export function validateOfflineTranscript(value: unknown): OfflineTranscript {
  if (!isRecord(value) || value.schema !== 1 ||
      typeof value.hostId !== 'string' || !isSessionId(value.sessionId) ||
      typeof value.title !== 'string' || !isTimestamp(value.savedAt) || !isTimestamp(value.openedAt) ||
      typeof value.complete !== 'boolean' ||
      typeof value.firstOrdinal !== 'number' || !Number.isSafeInteger(value.firstOrdinal) ||
      !Array.isArray(value.rows) || !value.rows.every(isStoredRow)) {
    throw new DataError('invalidDocument')
  }
  return {
    schema: 1,
    hostId: value.hostId,
    sessionId: value.sessionId,
    title: value.title,
    savedAt: value.savedAt,
    openedAt: value.openedAt,
    complete: value.complete,
    firstOrdinal: value.firstOrdinal,
    rows: value.rows
  }
}

/** UTF-8 bytes of the copy's JSON, as stored. */
export function offlineTranscriptBytes(copy: OfflineTranscript): number {
  return utf8ByteLength(JSON.stringify(copy))
}

/** Checks a copy and applies §9.2's row and size cut; used by the store and the desktop proxy. */
export function fitOfflineTranscript(value: unknown): OfflineTranscript {
  return applyLimits(validateOfflineTranscript(value))
}

function decodeTranscript(raw: string, hostId: HostId, sessionId: string): OfflineTranscript | undefined {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  const version = versionOf(value)
  if (version !== 1) return undefined
  try {
    const copy = validateOfflineTranscript(value)
    if (copy.hostId !== hostId || copy.sessionId !== sessionId) return undefined
    return copy
  } catch {
    return undefined
  }
}

/**
 * Keeps the newest rows within 400 rows and 4 MiB of JSON, cutting at a user row. The cut copy is
 * incomplete; the kept first user row's ordinal moves by the user rows dropped before it.
 */
function applyLimits(copy: OfflineTranscript): OfflineTranscript {
  const clones: OfflineTranscript = { ...copy, rows: [...copy.rows] }
  if (clones.rows.length <= MAX_OFFLINE_ROWS &&
      utf8ByteLength(JSON.stringify(clones)) <= MAX_OFFLINE_COPY_BYTES) {
    return clones
  }

  const rows = clones.rows
  const rowBytes = rows.map(row => utf8ByteLength(JSON.stringify(row)))
  const prefixBytes = [0]
  const prefixUsers = [0]
  for (const [index, row] of rows.entries()) {
    prefixBytes.push((prefixBytes[index] ?? 0) + (rowBytes[index] ?? 0))
    prefixUsers.push((prefixUsers[index] ?? 0) + (row.role === 'user' ? 1 : 0))
  }

  const firstAllowed = Math.max(0, rows.length - MAX_OFFLINE_ROWS)
  for (let start = firstAllowed; start < rows.length; start += 1) {
    if (rows[start]?.role !== 'user') continue
    const count = rows.length - start
    const firstOrdinal = clones.firstOrdinal + (prefixUsers[start] ?? 0)
    const base: OfflineTranscript = { ...clones, complete: false, firstOrdinal, rows: [] }
    const baseBytes = utf8ByteLength(JSON.stringify(base))
    const rowsBytes = (prefixBytes[rows.length] ?? 0) - (prefixBytes[start] ?? 0)
    const total = baseBytes + rowsBytes + Math.max(0, count - 1)
    if (total <= MAX_OFFLINE_COPY_BYTES) {
      return { ...clones, complete: false, firstOrdinal, rows: rows.slice(start) }
    }
  }

  const empty: OfflineTranscript = {
    ...clones,
    complete: false,
    firstOrdinal: clones.firstOrdinal + (prefixUsers[rows.length] ?? 0),
    rows: []
  }
  if (utf8ByteLength(JSON.stringify(empty)) > MAX_OFFLINE_COPY_BYTES) {
    throw new DataError('invalidDocument')
  }
  return empty
}

/** Key for the in-memory maps; JSON makes arbitrary session ids unambiguous. */
const memoryKey = (hostId: HostId, sessionId: string): string => JSON.stringify([hostId, sessionId])

interface MemoryEntry {
  hostId: HostId
  sessionId: string
  body: string
  openedAt: number
  savedAt: number
  bytes: number
}

/** In-memory backend for tests and the demo (design 0004 §9.6). */
export class MemoryOfflineTranscriptBackend implements OfflineTranscriptBackend {
  readonly #staged = new Map<string, MemoryEntry>()
  readonly #current = new Map<string, MemoryEntry>()

  read(hostId: HostId, sessionId: string): Promise<string | null> {
    return Promise.resolve(this.#current.get(memoryKey(hostId, sessionId))?.body ?? null)
  }

  write(copy: OfflineTranscriptWrite): Promise<void> {
    this.#staged.set(memoryKey(copy.hostId, copy.sessionId), {
      hostId: copy.hostId,
      sessionId: copy.sessionId,
      body: copy.body,
      openedAt: copy.openedAt,
      savedAt: copy.savedAt,
      bytes: utf8ByteLength(copy.body)
    })
    return Promise.resolve()
  }

  commit(hostId: HostId, sessionId: string): Promise<void> {
    const key = memoryKey(hostId, sessionId)
    const staged = this.#staged.get(key)
    if (!staged) return Promise.reject(new Error('No staged offline transcript to commit'))
    this.#current.set(key, staged)
    this.#staged.delete(key)
    return Promise.resolve()
  }

  delete(hostId: HostId, sessionId: string): Promise<void> {
    const key = memoryKey(hostId, sessionId)
    this.#staged.delete(key)
    this.#current.delete(key)
    return Promise.resolve()
  }

  list(): Promise<OfflineTranscriptSummary[]> {
    return Promise.resolve([...this.#current.values()].map(entry => ({
      hostId: entry.hostId,
      sessionId: entry.sessionId,
      openedAt: entry.openedAt,
      savedAt: entry.savedAt,
      bytes: entry.bytes
    })))
  }
}

function oldestFirst(a: OfflineTranscriptSummary, b: OfflineTranscriptSummary): number {
  if (a.openedAt !== b.openedAt) return a.openedAt - b.openedAt
  if (a.hostId !== b.hostId) return a.hostId < b.hostId ? -1 : 1
  if (a.sessionId !== b.sessionId) return a.sessionId < b.sessionId ? -1 : 1
  return 0
}

const sameKey = (entry: OfflineTranscriptSummary, hostId: HostId, sessionId: string): boolean =>
  entry.hostId === hostId && entry.sessionId === sessionId

/** Design 0004 §9.6 and §9.2: the cache store's limits, eviction and host check. */
export class OfflineTranscriptStore {
  readonly #backend: OfflineTranscriptBackend
  readonly #hosts: OfflineTranscriptHosts

  constructor(options: OfflineTranscriptStoreOptions) {
    this.#backend = options.backend
    this.#hosts = options.hosts
  }

  #generationOf(hostId: HostId): number {
    return this.#hosts.generation?.(hostId) ?? 0
  }

  /** Refuses a malformed or removed host, and a host whose data generation moved, under the queue. */
  async #requireHost(hostId: HostId, expected?: number): Promise<void> {
    const present = await this.#hosts.exclusive(async () => {
      if (!isHostId(hostId) || !await this.#hosts.has(hostId)) return false
      return expected === undefined || this.#generationOf(hostId) === expected
    })
    if (!present) throw new DataError('unknownHost')
  }

  get(hostId: HostId, sessionId: string): Promise<OfflineTranscript | undefined> {
    return serialize(this, async () => {
      if (!isSessionId(sessionId)) throw new DataError('invalidDocument')
      await this.#requireHost(hostId)
      const raw = await this.#backend.read(hostId, sessionId)
      if (raw === null) return undefined
      const copy = decodeTranscript(raw, hostId, sessionId)
      if (copy) return copy
      // A cache copy that cannot be read or is from a newer version is dropped, not repaired.
      await this.#backend.delete(hostId, sessionId)
      return undefined
    })
  }

  async put(input: OfflineTranscript): Promise<void> {
    const copy = fitOfflineTranscript(input)
    const body = JSON.stringify(copy)
    const generation = this.#generationOf(copy.hostId)
    return serialize(this, async () => {
      await this.#requireHost(copy.hostId, generation)
      // The staged write is large, so it runs off the hosts queue; the host is checked again
      // under that queue before the staged copy replaces the current one.
      await this.#backend.write({
        hostId: copy.hostId,
        sessionId: copy.sessionId,
        schema: copy.schema,
        body,
        openedAt: copy.openedAt,
        savedAt: copy.savedAt
      })
      const present = await this.#hosts.exclusive(async () => {
        if (!await this.#hosts.has(copy.hostId) || this.#generationOf(copy.hostId) !== generation) return false
        await this.#backend.commit(copy.hostId, copy.sessionId)
        await this.#evict(copy.hostId, copy.sessionId)
        return true
      })
      if (!present) {
        // The host went, or its data was cleared, while the copy was being written off the queue:
        // discard the stage (and anything left for that gone host).
        await this.#backend.delete(copy.hostId, copy.sessionId).catch(() => {})
        throw new DataError('unknownHost')
      }
    })
  }

  touch(hostId: HostId, sessionId: string, openedAt: number): Promise<void> {
    if (!isSessionId(sessionId) || !isTimestamp(openedAt)) return Promise.reject(new DataError('invalidDocument'))
    const generation = this.#generationOf(hostId)
    return serialize(this, async () => {
      await this.#requireHost(hostId, generation)
      const raw = await this.#backend.read(hostId, sessionId)
      if (raw === null) return
      const copy = decodeTranscript(raw, hostId, sessionId)
      if (!copy) {
        await this.#backend.delete(hostId, sessionId)
        return
      }
      const updated: OfflineTranscript = { ...copy, openedAt }
      await this.#backend.write({
        hostId,
        sessionId,
        schema: updated.schema,
        body: JSON.stringify(updated),
        openedAt,
        savedAt: updated.savedAt
      })
      const present = await this.#hosts.exclusive(async () => {
        if (!await this.#hosts.has(hostId) || this.#generationOf(hostId) !== generation) return false
        await this.#backend.commit(hostId, sessionId)
        await this.#evict(hostId, sessionId)
        return true
      })
      if (!present) {
        await this.#backend.delete(hostId, sessionId).catch(() => {})
        throw new DataError('unknownHost')
      }
    })
  }

  list(hostId: HostId): Promise<Array<{ sessionId: string; savedAt: number }>> {
    return serialize(this, async () => {
      await this.#requireHost(hostId)
      const entries = (await this.#backend.list())
        .filter(entry => entry.hostId === hostId)
        .sort((a, b) => a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0)
      return entries.map(entry => ({ sessionId: entry.sessionId, savedAt: entry.savedAt }))
    })
  }

  delete(hostId: HostId, sessionId: string): Promise<void> {
    return serialize(this, async () => {
      if (!isSessionId(sessionId)) throw new DataError('invalidDocument')
      await this.#hosts.exclusive(async () => {
        if (!isHostId(hostId) || !await this.#hosts.has(hostId)) throw new DataError('unknownHost')
        await this.#backend.delete(hostId, sessionId)
      })
    })
  }

  async deleteHost(hostId: HostId): Promise<void> {
    for (const entry of await this.#backend.list()) {
      if (entry.hostId === hostId) await this.#backend.delete(entry.hostId, entry.sessionId)
    }
  }

  async clear(): Promise<void> {
    for (const entry of await this.#backend.list()) {
      await this.#backend.delete(entry.hostId, entry.sessionId)
    }
  }

  /** Enforces 20 per host and 256 MiB overall, never dropping the copy just committed. */
  async #evict(hostId: HostId, sessionId: string): Promise<void> {
    let entries = await this.#backend.list()
    while (entries.filter(entry => entry.hostId === hostId).length > MAX_OFFLINE_PER_HOST) {
      const victim = entries
        .filter(entry => entry.hostId === hostId && !sameKey(entry, hostId, sessionId))
        .sort(oldestFirst)[0]
      if (!victim) break
      await this.#backend.delete(victim.hostId, victim.sessionId)
      entries = entries.filter(entry => !sameKey(entry, victim.hostId, victim.sessionId))
    }
    while (entries.reduce((total, entry) => total + entry.bytes, 0) > MAX_OFFLINE_TOTAL_BYTES) {
      const victim = entries
        .filter(entry => !sameKey(entry, hostId, sessionId))
        .sort(oldestFirst)[0]
      if (!victim) break
      await this.#backend.delete(victim.hostId, victim.sessionId)
      entries = entries.filter(entry => !sameKey(entry, victim.hostId, victim.sessionId))
    }
  }
}
