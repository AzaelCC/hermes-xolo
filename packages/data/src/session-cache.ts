// Design 0002 §5.2 and design 0004 §4.7: the latest session list per host, so the list opens instantly.
import type { HostId } from '@xolo/hermes-client/host'
import type { DocumentStore } from './documents'
import { DataError } from './errors'
import { sessionListKey, type DocumentHostRepository } from './hosts'
import type { SessionListDocument } from './model'
import { isHostId } from './secrets'

export class SessionCache {
  readonly #documents: DocumentStore
  readonly #hosts: DocumentHostRepository

  constructor(documents: DocumentStore, hosts: DocumentHostRepository) {
    this.#documents = documents
    this.#hosts = hosts
  }

  /**
   * Undefined when nothing is cached, a list never fetched (`fetchedAt: 0`, as a migrated one)
   * included; an unreadable or newer entry is an error, as for any document.
   */
  async cached(hostId: HostId): Promise<SessionListDocument | undefined> {
    if (!isHostId(hostId)) throw new DataError('unknownHost')
    const read = await this.#documents.get<SessionListDocument>(sessionListKey(hostId))
    if (read.kind === 'absent') return undefined
    if (read.kind === 'ok') return read.value.fetchedAt === 0 ? undefined : read.value
    throw new DataError(read.kind)
  }

  /** Only for a stored host: a list that arrives after its host was removed is refused. */
  store(hostId: HostId, list: SessionListDocument): Promise<void> {
    return this.#hosts.exclusive(async () => {
      if (!isHostId(hostId) || !await this.#hosts.has(hostId)) throw new DataError('unknownHost')
      await this.#documents.set(sessionListKey(hostId), list)
    })
  }
}
