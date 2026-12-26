// Design 0004 §10: one draft per session, kept in the document store under `drafts.<hostId>`,
// bounded in size and sharing the hosts document's write queue (design 0004 §11).
import type { HostId } from '@xolo/hermes-client/host'
import type { DocumentStore } from './documents'
import { DataError } from './errors'
import type { DocumentHostRepository } from './hosts'
import {
  MAX_DRAFT_BYTES_PER_HOST,
  MAX_DRAFT_BYTES_TOTAL,
  MAX_DRAFT_CHARS,
  type DraftEntry,
  type DraftsDocument
} from './model'
import { isHostId } from './secrets'

export interface DraftStore {
  get(hostId: HostId, sessionId: string): Promise<string | undefined>
  /** An empty string deletes the draft. */
  set(hostId: HostId, sessionId: string, text: string): Promise<void>
  delete(hostId: HostId, sessionId: string): Promise<void>
}

export interface DraftStoreOptions {
  now?: () => number
}

const DRAFT_PREFIX = 'drafts.'
const MAX_SESSION_ID_CHARS = 256

export const draftKey = (hostId: HostId): string => `${DRAFT_PREFIX}${hostId}`

/** A session id the bridge and the store accept: 1 to 256 characters (design 0004 §13). */
export const isSessionId = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= MAX_SESSION_ID_CHARS

function checkHostId(hostId: unknown): asserts hostId is HostId {
  if (!isHostId(hostId)) throw new DataError('unknownHost')
}

function checkSessionId(sessionId: unknown): asserts sessionId is string {
  if (!isSessionId(sessionId)) throw new DataError('invalidDocument')
}

/** UTF-8 byte length without platform globals; JSON is measured as it lands on disk. */
function utf8Bytes(text: string): number {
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

const EMPTY_DRAFTS_DOCUMENT_BYTES = utf8Bytes(JSON.stringify({ schema: 1, drafts: {} }))

function entryBytes(sessionId: string, entry: DraftEntry): number {
  // `"sessionId":{...}` as it appears inside the drafts object.
  return utf8Bytes(JSON.stringify(sessionId)) + 1 + utf8Bytes(JSON.stringify(entry))
}

/** The JSON byte size of a non-empty drafts document; an empty one is deleted, so it counts as 0. */
function documentBytes(drafts: ReadonlyMap<string, DraftEntry>): number {
  if (drafts.size === 0) return 0
  let bytes = EMPTY_DRAFTS_DOCUMENT_BYTES + drafts.size - 1
  for (const [sessionId, entry] of drafts) bytes += entryBytes(sessionId, entry)
  return bytes
}

function toDocument(drafts: ReadonlyMap<string, DraftEntry>): DraftsDocument {
  // Object.fromEntries keeps session ids such as `__proto__` as ordinary own keys.
  return { schema: 1, drafts: Object.fromEntries(drafts) }
}

function oldestDraft(drafts: ReadonlyMap<string, DraftEntry>, protectedSession: string): string | undefined {
  let oldest: string | undefined
  let oldestAt = Infinity
  for (const [sessionId, entry] of drafts) {
    if (sessionId === protectedSession) continue
    if (entry.updatedAt < oldestAt || (entry.updatedAt === oldestAt && oldest !== undefined && sessionId < oldest)) {
      oldest = sessionId
      oldestAt = entry.updatedAt
    }
  }
  return oldest
}

interface DraftRef {
  hostKey: string
  sessionId: string
  drafts: Map<string, DraftEntry>
}

function oldestAcross(
  hosts: ReadonlyMap<string, Map<string, DraftEntry>>,
  protectedHost: string,
  protectedSession: string
): DraftRef | undefined {
  let oldest: DraftRef | undefined
  let oldestAt = Infinity
  for (const [hostKey, drafts] of hosts) {
    for (const [sessionId, entry] of drafts) {
      if (hostKey === protectedHost && sessionId === protectedSession) continue
      const earlier = entry.updatedAt < oldestAt ||
        (entry.updatedAt === oldestAt && oldest !== undefined &&
          (hostKey < oldest.hostKey || (hostKey === oldest.hostKey && sessionId < oldest.sessionId)))
      if (earlier) {
        oldest = { hostKey, sessionId, drafts }
        oldestAt = entry.updatedAt
      }
    }
  }
  return oldest
}

/** Every host document holds at most 512 KiB, so at most this many fit in the 2 MiB cap. */
const MAX_DRAFT_DOCUMENTS_TOTAL = MAX_DRAFT_BYTES_TOTAL / MAX_DRAFT_BYTES_PER_HOST

/**
 * Draft writes run on the hosts document's queue: a write that races a host removal is refused
 * and nothing outlives the host. An unreadable or newer drafts document is never overwritten.
 */
export class DocumentDraftStore implements DraftStore {
  readonly #documents: DocumentStore
  readonly #hosts: DocumentHostRepository
  readonly #now: () => number

  constructor(documents: DocumentStore, hosts: DocumentHostRepository, options: DraftStoreOptions = {}) {
    this.#documents = documents
    this.#hosts = hosts
    this.#now = options.now ?? Date.now
  }

  async get(hostId: HostId, sessionId: string): Promise<string | undefined> {
    checkHostId(hostId)
    checkSessionId(sessionId)
    return this.#hosts.exclusive(async () => {
      if (!await this.#hosts.has(hostId)) throw new DataError('unknownHost')
      const read = await this.#documents.get<DraftsDocument>(draftKey(hostId))
      if (read.kind === 'absent' || read.kind === 'unreadable' || read.kind === 'newer') return undefined
      const drafts = new Map(Object.entries(read.value.drafts))
      return drafts.get(sessionId)?.text
    })
  }

  async set(hostId: HostId, sessionId: string, text: string): Promise<void> {
    checkHostId(hostId)
    checkSessionId(sessionId)
    if (typeof text !== 'string') throw new DataError('invalidDocument')
    if (text.length > MAX_DRAFT_CHARS) throw new DataError('tooLarge')
    const generation = this.#hosts.generation(hostId)
    await this.#hosts.exclusive(async () => {
      if (!await this.#hosts.has(hostId) || this.#hosts.generation(hostId) !== generation) {
        throw new DataError('unknownHost')
      }
      if (text === '') return this.#deleteDraft(hostId, sessionId)
      await this.#writeDraft(hostId, sessionId, text)
    })
  }

  async delete(hostId: HostId, sessionId: string): Promise<void> {
    checkHostId(hostId)
    checkSessionId(sessionId)
    await this.#hosts.exclusive(async () => {
      if (!await this.#hosts.has(hostId)) throw new DataError('unknownHost')
      await this.#deleteDraft(hostId, sessionId)
    })
  }

  async #readForWrite(hostId: HostId): Promise<Map<string, DraftEntry>> {
    const read = await this.#documents.get<DraftsDocument>(draftKey(hostId))
    if (read.kind === 'unreadable' || read.kind === 'newer') throw new DataError(read.kind)
    return read.kind === 'ok' ? new Map(Object.entries(read.value.drafts)) : new Map()
  }

  async #deleteDraft(hostId: HostId, sessionId: string): Promise<void> {
    const key = draftKey(hostId)
    const drafts = await this.#readForWrite(hostId)
    if (!drafts.delete(sessionId)) return
    if (drafts.size === 0) await this.#documents.delete(key)
    else await this.#documents.set(key, toDocument(drafts))
  }

  async #writeDraft(hostId: HostId, sessionId: string, text: string): Promise<void> {
    const key = draftKey(hostId)
    const current = await this.#readForWrite(hostId)
    current.set(sessionId, { text, updatedAt: this.#now() })

    // First bring this host's document under 512 KiB, never removing the draft being written.
    let currentBytes = documentBytes(current)
    while (currentBytes > MAX_DRAFT_BYTES_PER_HOST) {
      const oldest = oldestDraft(current, sessionId)
      if (oldest === undefined) break
      const entry = current.get(oldest)
      if (entry) currentBytes -= entryBytes(oldest, entry) + 1
      current.delete(oldest)
    }

    // With at most this many draft documents in all, 512 KiB each cannot pass 2 MiB, so the
    // common case skips parsing every other host's document (the desktop read parses data.json).
    const otherKeys = (await this.#documents.keys(DRAFT_PREFIX)).filter(otherKey => otherKey !== key)
    if (otherKeys.length < MAX_DRAFT_DOCUMENTS_TOTAL) {
      await this.#documents.set(key, toDocument(current))
      return
    }

    // Then read every host's draft document so the cap in all is enforced across hosts too.
    const hosts = new Map<string, Map<string, DraftEntry>>([[key, current]])
    for (const otherKey of otherKeys) {
      const read = await this.#documents.get<DraftsDocument>(otherKey)
      // An unreadable or newer document is never touched, and cannot be counted as writable drafts.
      if (read.kind !== 'ok') continue
      const drafts = new Map(Object.entries(read.value.drafts))
      if (drafts.size > 0) hosts.set(otherKey, drafts)
    }

    const sizes = new Map<string, number>()
    let totalBytes = 0
    for (const [hostKey, drafts] of hosts) {
      const bytes = documentBytes(drafts)
      sizes.set(hostKey, bytes)
      totalBytes += bytes
    }
    const changed = new Set<string>([key])
    while (totalBytes > MAX_DRAFT_BYTES_TOTAL) {
      const oldest = oldestAcross(hosts, key, sessionId)
      if (oldest === undefined) break
      const before = sizes.get(oldest.hostKey) ?? 0
      oldest.drafts.delete(oldest.sessionId)
      const after = documentBytes(oldest.drafts)
      sizes.set(oldest.hostKey, after)
      totalBytes -= before - after
      changed.add(oldest.hostKey)
    }

    await this.#documents.set(key, toDocument(current))
    const others = [...hosts.entries()]
      .filter(([hostKey]) => hostKey !== key && changed.has(hostKey))
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    for (const [otherKey, drafts] of others) {
      if (drafts.size === 0) await this.#documents.delete(otherKey)
      else await this.#documents.set(otherKey, toDocument(drafts))
    }
  }
}
