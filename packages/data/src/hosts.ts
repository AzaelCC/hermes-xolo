// Design 0002 §5.1: the hosts document and each host's header values in the SecretStore.
import {
  HermesError,
  hostUrl,
  MANAGED_HEADERS,
  Secret,
  type HostConfig,
  type HostId,
  type Random
} from '@xolo/hermes-client/host'
import type { DocumentStore } from './documents'
import { draftKey } from './drafts'
import { DataError } from './errors'
import { MAX_HEADERS, MAX_HOSTS, type HostsDocument, type StoredHost } from './model'
import { OfflineTranscriptStore, type OfflineTranscriptBackend } from './offline'
import { serialize } from './queue'
import { authSecretKey, headerSecretKey, type IndexedSecretStore } from './secrets'

export const HOSTS_DOCUMENT_KEY = 'hosts'
export const sessionListKey = (hostId: HostId): string => `sessions.${hostId}`

/** What the UI may know about a host: no header value and no auth state. */
export interface HostSummary {
  id: HostId
  displayName: string
  baseUrl: string
  allowCleartext: boolean
  profile?: string
  headerNames: string[]
  lastUsedAt: number
}

export interface HostDraft {
  baseUrl: string
  displayName?: string
  allowCleartext: boolean
  profile?: string
  /** Every value goes straight to the SecretStore; an update replaces them all. */
  headers: Array<{ name: string; value: string }>
}

export interface HostRepository {
  list(): Promise<HostSummary[]>
  onChange(handler: () => void): () => void
  add(draft: HostDraft): Promise<HostId>
  update(id: HostId, draft: HostDraft): Promise<void>
  remove(id: HostId): Promise<void>
  markUsed(id: HostId): Promise<void>
  /** With header values; only the code that builds a HostSession calls it. */
  config(id: HostId): Promise<HostConfig>
}

export interface HostRepositoryOptions {
  documents: DocumentStore
  secrets: IndexedSecretStore
  offline: OfflineTranscriptBackend
  random: Pick<Random, 'bytes'>
  now?: () => number
}

/** A draft checked and normalised; header values are still plain strings for the SecretStore. */
export interface ValidDraft {
  baseUrl: string
  displayName: string
  allowCleartext: boolean
  profile?: string
  headers: Array<{ name: string; value: string }>
}

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/

/**
 * `scheme://host[:port][/prefix]`, without a trailing slash. Refuses anything that is not http or
 * https, that carries a user name, query or fragment, or whose prefix @xolo/hermes-client would
 * refuse, and applies design 0001 §3.2's cleartext rule with the same function every request uses.
 */
export function normalizeBaseUrl(input: string, allowCleartext: boolean): string {
  let url: URL
  try { url = new URL(input.trim()) } catch { throw new DataError('invalidUrl') }
  if (!/^https?:$/.test(url.protocol) || url.username !== '' || url.password !== '' ||
      url.hostname === '' || /[?#]/.test(input)) {
    throw new DataError('invalidUrl')
  }
  const baseUrl = `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`
  try {
    hostUrl({ baseUrl, allowCleartext }, '/api/status')
  } catch (error) {
    if (error instanceof HermesError && error.detail.kind === 'cleartextRefused') {
      throw new DataError('cleartextRefused')
    }
    throw new DataError('invalidUrl')
  }
  return baseUrl
}

export function validateDraft(draft: HostDraft): ValidDraft {
  const allowCleartext = draft.allowCleartext === true
  const baseUrl = normalizeBaseUrl(draft.baseUrl, allowCleartext)
  if (!Array.isArray(draft.headers)) throw new DataError('invalidHeader')
  if (draft.headers.length > MAX_HEADERS) throw new DataError('tooManyHeaders')
  const seen = new Set<string>()
  const headers = draft.headers.map(({ name, value }) => {
    if (typeof name !== 'string' || typeof value !== 'string' || !HEADER_NAME.test(name) ||
        MANAGED_HEADERS.includes(name.toLowerCase()) || seen.has(name.toLowerCase()) ||
        value === '' || /[\r\n\0]/.test(value)) {
      throw new DataError('invalidHeader')
    }
    seen.add(name.toLowerCase())
    return { name, value }
  })
  const displayName = draft.displayName?.trim() || new URL(baseUrl).host
  const profile = draft.profile?.trim()
  return {
    baseUrl,
    displayName,
    // The opt-in means nothing for https; store it only where it changes what is allowed.
    allowCleartext: allowCleartext && baseUrl.startsWith('http:'),
    ...(profile ? { profile } : {}),
    headers
  }
}

/**
 * The name to prefill the edit form with. `validateDraft` derives a saved name from the URL's host
 * when the draft left it empty, so a name equal to the current URL's host was not typed: the form
 * starts empty and a new URL derives a new name. Any other name is the user's and stays.
 */
export function editableDisplayName(host: HostSummary): string {
  return host.displayName === new URL(host.baseUrl).host ? '' : host.displayName
}

/** A version 4 UUID from the platform's secure random bytes. */
export function randomUuid(random: Pick<Random, 'bytes'>): string {
  const bytes = random.bytes(16)
  if (bytes.length !== 16) throw new DataError('storage')
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function summary(host: StoredHost): HostSummary {
  return {
    id: host.id,
    displayName: host.displayName,
    baseUrl: host.baseUrl,
    allowCleartext: host.allowCleartext,
    ...(host.profile !== undefined ? { profile: host.profile } : {}),
    headerNames: [...host.headerNames],
    lastUsedAt: host.lastUsedAt
  }
}

/**
 * Every change to the hosts document and the session cache runs on one queue per DocumentStore,
 * so a late cache write cannot outlive its host's removal. Secret writes run on the
 * IndexedSecretStore's own queue, which never waits on this one.
 */
export class DocumentHostRepository implements HostRepository {
  /** The host-bound offline store, built over this repository's queue and host check. */
  readonly offline: OfflineTranscriptStore
  readonly #documents: DocumentStore
  readonly #secrets: IndexedSecretStore
  readonly #random: Pick<Random, 'bytes'>
  readonly #now: () => number
  readonly #handlers = new Set<() => void>()
  /** Bumped whenever a host's drafts and offline copies are cleared, to refuse in-flight writes. */
  readonly #generations = new Map<HostId, number>()

  constructor(options: HostRepositoryOptions) {
    this.#documents = options.documents
    this.#secrets = options.secrets
    this.#random = options.random
    this.#now = options.now ?? Date.now
    this.offline = new OfflineTranscriptStore({ backend: options.offline, hosts: this })
  }

  async list(): Promise<HostSummary[]> {
    return (await this.#read()).hosts.map(summary)
  }

  onChange(handler: () => void): () => void {
    this.#handlers.add(handler)
    return () => { this.#handlers.delete(handler) }
  }

  async add(draft: HostDraft): Promise<HostId> {
    const valid = validateDraft(draft)
    return this.#change(async () => {
      const document = await this.#read()
      if (document.hosts.length >= MAX_HOSTS) throw new DataError('tooManyHosts')
      const id = randomUuid(this.#random)
      // Practically never; a random source that repeats itself must not overwrite another host.
      if (document.hosts.some(host => host.id === id)) throw new DataError('storage')
      const now = this.#now()
      try {
        await this.#writeHeaders(id, valid.headers)
        await this.#documents.set(HOSTS_DOCUMENT_KEY, {
          ...document,
          hosts: [...document.hosts, { ...this.#stored(id, valid), createdAt: now, lastUsedAt: now }]
        })
      } catch (error) {
        // Values already written stay indexed, so this or the next cleanup can find them.
        await this.#secrets.removeHost(id).catch(() => {})
        throw error
      }
      return id
    })
  }

  async update(id: HostId, draft: HostDraft): Promise<void> {
    await this.updateHost(id, validateDraft(draft))
  }

  /**
   * Values first, then the document, then the slots no header uses any more. When the URL
   * changes, the stored session is deleted: a token is never sent to a host it was not issued by.
   */
  updateHost(id: HostId, valid: ValidDraft): Promise<{ baseUrlChanged: boolean }> {
    return this.#change(async () => {
      const document = await this.#read()
      const current = document.hosts.find(host => host.id === id)
      if (!current) throw new DataError('unknownHost')
      const baseUrlChanged = current.baseUrl !== valid.baseUrl
      if (baseUrlChanged) await this.#secrets.delete(authSecretKey(id))
      const previous: Array<string | null> = []
      for (const slot of current.headerNames.keys()) previous.push(await this.#secrets.get(headerSecretKey(id, slot)))
      try {
        await this.#writeHeaders(id, valid.headers)
        await this.#documents.set(HOSTS_DOCUMENT_KEY, {
          ...document,
          hosts: document.hosts.map(host => host.id === id
            ? { ...this.#stored(id, valid), createdAt: host.createdAt, lastUsedAt: host.lastUsedAt }
            : host)
        })
      } catch (error) {
        // The document still names the old headers: put their values back, so no request pairs an
        // old name with a new value.
        await this.#restoreHeaders(id, previous, valid.headers.length).catch(() => {})
        throw error
      }
      for (let slot = valid.headers.length; slot < MAX_HEADERS; slot += 1) {
        await this.#secrets.delete(headerSecretKey(id, slot))
      }
      return { baseUrlChanged }
    })
  }

  /**
   * Its secrets and index entry (`removeHost`), then its session cache, drafts and offline copies
   * (design 0004 §11), then its entry.
   */
  remove(id: HostId): Promise<void> {
    return this.#change(async () => {
      const document = await this.#read()
      if (!document.hosts.some(host => host.id === id)) throw new DataError('unknownHost')
      await this.#secrets.removeHost(id)
      await this.#documents.delete(sessionListKey(id))
      await this.#deleteHostData(id)
      await this.#documents.set(HOSTS_DOCUMENT_KEY, {
        ...document,
        hosts: document.hosts.filter(host => host.id !== id)
      })
    })
  }

  /** Deletes a host's drafts document and offline copies, under the shared queue. */
  clearHostData(id: HostId): Promise<void> {
    return this.exclusive(() => this.#deleteHostData(id))
  }

  /** Identifies a host's current data generation for writes that must not outlive a clear. */
  generation(id: HostId): number {
    return this.#generations.get(id) ?? 0
  }

  markUsed(id: HostId): Promise<void> {
    return this.#change(async () => {
      const document = await this.#read()
      if (!document.hosts.some(host => host.id === id)) throw new DataError('unknownHost')
      const now = this.#now()
      await this.#documents.set(HOSTS_DOCUMENT_KEY, {
        ...document,
        hosts: document.hosts.map(host => host.id === id ? { ...host, lastUsedAt: now } : host)
      })
    })
  }

  async config(id: HostId): Promise<HostConfig> {
    const host = (await this.#read()).hosts.find(stored => stored.id === id)
    if (!host) throw new DataError('unknownHost')
    const customHeaders = []
    for (const [slot, name] of host.headerNames.entries()) {
      const value = await this.#secrets.get(headerSecretKey(id, slot))
      // Sending the request without it would fail at the proxy with a less useful error.
      if (value === null) throw new DataError('missingSecret')
      customHeaders.push({ name, value: new Secret(value) })
    }
    return {
      id,
      baseUrl: host.baseUrl,
      customHeaders,
      allowCleartext: host.allowCleartext,
      ...(host.profile !== undefined ? { profile: host.profile } : {})
    }
  }

  /** Whether a host is stored; callers that must not race a removal run inside `exclusive`. */
  async has(id: HostId): Promise<boolean> {
    return (await this.#read()).hosts.some(host => host.id === id)
  }

  /** Runs `work` on the queue shared by every change to the hosts document and the cache. */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    return serialize(this.#documents, work)
  }

  /**
   * The confirmed Reset Xolo only: every secret first, including those of hosts the index lost,
   * then `DocumentStore.reset()`, then the offline store. Works when the documents are unreadable
   * or newer.
   */
  reset(): Promise<void> {
    return this.#change(async () => {
      const read = await this.#documents.get<HostsDocument>(HOSTS_DOCUMENT_KEY)
      await this.#secrets.reset(read.kind === 'ok' ? read.value.hosts.map(host => host.id) : [])
      await this.#documents.reset()
      await this.offline.clear()
    })
  }

  async #deleteHostData(id: HostId): Promise<void> {
    try {
      await this.#documents.delete(draftKey(id))
      await this.offline.deleteHost(id)
    } finally {
      // Bumping at the end refuses every write that began before or during the clear, while
      // writes started after it are new.
      this.#generations.set(id, this.generation(id) + 1)
    }
  }

  async #read(): Promise<HostsDocument> {
    const read = await this.#documents.get<HostsDocument>(HOSTS_DOCUMENT_KEY)
    if (read.kind === 'absent') return { schema: 1, hosts: [] }
    if (read.kind === 'ok') return read.value
    throw new DataError(read.kind)
  }

  async #change<T>(work: () => Promise<T>): Promise<T> {
    const result = await this.exclusive(work)
    for (const handler of this.#handlers) {
      try { handler() } catch { /* An observer cannot undo or fail a stored change. */ }
    }
    return result
  }

  async #restoreHeaders(id: HostId, previous: Array<string | null>, written: number): Promise<void> {
    for (let slot = 0; slot < Math.max(previous.length, written); slot += 1) {
      const value = previous[slot]
      if (value === undefined || value === null) await this.#secrets.delete(headerSecretKey(id, slot))
      else await this.#secrets.set(headerSecretKey(id, slot), value)
    }
  }

  async #writeHeaders(id: HostId, headers: ValidDraft['headers']): Promise<void> {
    for (const [slot, header] of headers.entries()) {
      await this.#secrets.set(headerSecretKey(id, slot), header.value)
    }
  }

  #stored(id: HostId, valid: ValidDraft): Omit<StoredHost, 'createdAt' | 'lastUsedAt'> {
    return {
      id,
      displayName: valid.displayName,
      baseUrl: valid.baseUrl,
      allowCleartext: valid.allowCleartext,
      ...(valid.profile !== undefined ? { profile: valid.profile } : {}),
      headerNames: valid.headers.map(header => header.name)
    }
  }
}
