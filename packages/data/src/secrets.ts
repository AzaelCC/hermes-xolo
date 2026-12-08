import type { HostId, SecretStore } from '@xolo/hermes-client/host'
import type { DocumentRead, DocumentStore } from './documents'
import { DataError } from './errors'
import { INSTALL_DOCUMENT_KEY, installSchema, MAX_HEADERS, type InstallDocument } from './model'
import { serialize } from './queue'

export const SECRET_HOST_INDEX = 'xolo.hosts'

export const isHostId = (value: unknown): value is HostId =>
  typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value)

function checkHostId(hostId: HostId): void {
  if (!isHostId(hostId)) throw new DataError('invalidSecretKey')
}

export function authSecretKey(hostId: HostId): string {
  checkHostId(hostId)
  return `hermes.auth.${hostId}`
}

export function headerSecretKey(hostId: HostId, slot: number): string {
  checkHostId(hostId)
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_HEADERS) throw new DataError('invalidSecretKey')
  return `host.header.${hostId}.${slot}`
}

function hostForKey(key: string): HostId {
  const match = /^(?:hermes\.auth\.([A-Za-z0-9_-]+)|host\.header\.([A-Za-z0-9_-]+)\.(\d+))$/.exec(key)
  const hostId = match?.[1] ?? match?.[2]
  if (!hostId) throw new DataError('invalidSecretKey')
  // The builder defines both the cap and canonical spelling; cleanup uses that same builder.
  if (match?.[3] !== undefined && key !== headerSecretKey(hostId, Number(match[3]))) {
    throw new DataError('invalidSecretKey')
  }
  return hostId
}

export type InstallRead = Exclude<DocumentRead<InstallDocument>, { kind: 'absent' }>

export interface IndexedSecretStoreOptions {
  store: SecretStore
  documents: DocumentStore
  /** Called only for an absent install. UUID generation and the clock belong to the platform. */
  createInstall(): InstallDocument
}

/**
 * The trusted runtime passes this wrapper to every HostSession and secret writer, never the raw
 * adapter. Startup, index changes and every secret write share the backing store's one queue.
 */
export class IndexedSecretStore implements SecretStore {
  readonly #store: SecretStore
  readonly #documents: DocumentStore
  readonly #createInstall: () => InstallDocument
  #install: InstallDocument | undefined

  constructor(options: IndexedSecretStoreOptions) {
    this.#store = options.store
    this.#documents = options.documents
    this.#createInstall = options.createInstall
  }

  /** Protected install documents return their read state without touching the secret store. */
  initialize(): Promise<InstallRead> {
    return this.#run(() => this.#initialize())
  }

  get(key: string): Promise<string | null> {
    return this.#run(async () => {
      hostForKey(key)
      await this.#ready()
      return this.#store.get(key)
    })
  }

  set(key: string, value: string): Promise<void> {
    return this.#run(async () => {
      const hostId = hostForKey(key)
      await this.#ready()
      const ids = await this.#readIndex()
      if (!ids.includes(hostId)) await this.#store.set(SECRET_HOST_INDEX, JSON.stringify([...ids, hostId]))
      await this.#store.set(key, value)
    })
  }

  delete(key: string): Promise<void> {
    return this.#run(async () => {
      hostForKey(key)
      await this.#ready()
      // Sign-out removes only the session; header values still belong to this indexed host.
      await this.#store.delete(key)
    })
  }

  /** A repository removes the document entry only after this finishes successfully. */
  removeHost(hostId: HostId): Promise<void> {
    return this.#run(async () => {
      checkHostId(hostId)
      await this.#ready()
      const ids = await this.#readIndex()
      await this.#deleteHostKeys(hostId)
      if (ids.includes(hostId)) {
        const remaining = ids.filter(id => id !== hostId)
        if (remaining.length) await this.#store.set(SECRET_HOST_INDEX, JSON.stringify(remaining))
        else await this.#store.delete(SECRET_HOST_INDEX)
      }
    })
  }

  /**
   * The confirmed Reset Xolo flow only: deletes every key of every indexed host and of `hostIds`,
   * then the index. It does not need a readable install document, and an unreadable index is
   * deleted too, since nothing could ever read it again. The next operation re-initializes.
   */
  reset(hostIds: readonly HostId[] = []): Promise<void> {
    return this.#run(async () => {
      let indexed: HostId[] = []
      try { indexed = await this.#readIndex() } catch (error) {
        if (!(error instanceof DataError) || error.kind !== 'unreadableIndex') throw error
      }
      for (const id of new Set([...indexed, ...hostIds.filter(isHostId)])) await this.#deleteHostKeys(id)
      await this.#store.delete(SECRET_HOST_INDEX)
      this.#install = undefined
    })
  }

  #run<T>(operation: () => Promise<T>): Promise<T> {
    return serialize(this.#store, async () => {
      try { return await operation() } catch (error) {
        if (error instanceof DataError) throw error
        throw new DataError('storage')
      }
    })
  }

  async #initialize(): Promise<InstallRead> {
    if (this.#install) return { kind: 'ok', value: this.#install }
    const result = await this.#documents.get<InstallDocument>(INSTALL_DOCUMENT_KEY)
    if (result.kind === 'unreadable' || result.kind === 'newer') return result
    if (result.kind === 'ok') {
      this.#install = result.value
      return result
    }
    const install = this.#createInstall()
    if (!installSchema.isValid(install)) throw new DataError('invalidDocument')
    const ids = await this.#readIndex()
    for (const id of ids) await this.#deleteHostKeys(id)
    await this.#store.delete(SECRET_HOST_INDEX)
    await this.#documents.set(INSTALL_DOCUMENT_KEY, install)
    this.#install = install
    return { kind: 'ok', value: install }
  }

  async #ready(): Promise<void> {
    const result = await this.#initialize()
    if (result.kind === 'unreadable' || result.kind === 'newer') throw new DataError(result.kind)
  }

  async #readIndex(): Promise<HostId[]> {
    const raw = await this.#store.get(SECRET_HOST_INDEX)
    if (raw === null) return []
    let ids: unknown
    try { ids = JSON.parse(raw) } catch { throw new DataError('unreadableIndex') }
    // Losing this index would strand keys that a SecretStore cannot enumerate. Fail closed.
    if (!Array.isArray(ids) || !ids.every(isHostId)) throw new DataError('unreadableIndex')
    return [...new Set(ids)]
  }

  async #deleteHostKeys(hostId: HostId): Promise<void> {
    await this.#store.delete(authSecretKey(hostId))
    for (let slot = 0; slot < MAX_HEADERS; slot += 1) {
      await this.#store.delete(headerSecretKey(hostId, slot))
    }
  }
}
