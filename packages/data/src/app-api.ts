// Design 0002 §6: everything the UI asks of the trusted runtime. On mobile the UI holds this object;
// on desktop it lives in Electron main and the renderer reaches it over IPC.
import {
  HostSession,
  type AuthState,
  type HostApi,
  type HostId,
  type HostSessionAdapters,
  type Random
} from '@xolo/hermes-client/host'
import type { DocumentStore } from './documents'
import { DocumentDraftStore, type DraftStore } from './drafts'
import { DataError } from './errors'
import { DocumentHostRepository, validateDraft, type HostRepository } from './hosts'
import type { SessionListDocument } from './model'
import type { OfflineTranscriptBackend, OfflineTranscriptStore } from './offline'
import type { IndexedSecretStore, InstallRead } from './secrets'
import { SessionCache } from './session-cache'

export interface AppApi {
  hosts: Pick<HostRepository, 'list' | 'onChange' | 'add' | 'update' | 'remove' | 'markUsed'>
  sessions: {
    cached(hostId: HostId): Promise<SessionListDocument | undefined>
    store(hostId: HostId, list: SessionListDocument): Promise<void>
  }
  offline: Pick<OfflineTranscriptStore, 'get' | 'put' | 'touch' | 'list' | 'delete'>
  host(hostId: HostId): HostApi
  onAuthState(handler: (hostId: HostId, state: AuthState) => void): () => void
  /** False when secrets last only until the app quits (Linux without a keyring, §4.2). */
  secretsPersist(): Promise<boolean>
  reset(): Promise<void>
  drafts: DraftStore
}

export interface AppApiOptions {
  documents: DocumentStore
  /** The indexed wrapper; the raw platform store stays with the composition root. */
  secrets: IndexedSecretStore
  /** Every HostSession adapter but the secret store, which is always `secrets`. */
  adapters: Omit<HostSessionAdapters, 'secretStore'> & { random: Random }
  /**
   * From the platform's SecretStore; desktop reports false for Linux's `basic_text`. Required, so
   * every composition root decides.
   */
  secretsPersist: boolean
  /** Platform storage for offline transcript copies; in memory until the platform backends land. */
  offline: OfflineTranscriptBackend
  now?: () => number
}

interface Live {
  session: Promise<HostSession>
  unsubscribe?: () => void
  /** Calls under way on this session, sign-ins and the refreshes inside requests included. */
  busy: number
  /** Built from a configuration since edited; replaced once no call is under way. */
  stale: boolean
}

/** Builds the trusted runtime's AppApi: one HostSession per host, from `HostRepository.config()`. */
export function createAppApi(options: AppApiOptions): AppApi {
  const { documents, secrets, adapters } = options

  // Design 0002 §4.3: on launch, before anything else reads a secret. Starting it here means an
  // absent install's cleanup happens even when the first screen only lists hosts. `initialize()`
  // caches an OK install, so the check below costs one promise after the first call.
  void secrets.initialize().catch(() => { /* A host operation reports the failure and its kind. */ })

  /** While protected, ordinary host operations fail as a protected hosts document does (§3). */
  async function requireInstall(): Promise<void> {
    let read: InstallRead
    try {
      read = await secrets.initialize()
    } catch (error) {
      // An absent install whose index cannot be read is unrecoverable by retrying. Reset Xolo
      // deletes such an index (§4.3), so Hosts must offer it as it does for an unreadable install.
      if (error instanceof DataError && error.kind === 'unreadableIndex') throw new DataError('unreadable')
      throw error
    }
    if (read.kind === 'unreadable' || read.kind === 'newer') throw new DataError(read.kind)
  }
  const repository = new DocumentHostRepository({
    documents, secrets, offline: options.offline, random: adapters.random,
    ...(options.now ? { now: options.now } : {})
  })
  const cache = new SessionCache(documents, repository)
  const offlineStore = repository.offline
  const drafts = new DocumentDraftStore(documents, repository, options.now ? { now: options.now } : {})
  const live = new Map<HostId, Live>()
  const authHandlers = new Set<(hostId: HostId, state: AuthState) => void>()
  const changeHandlers = new Set<() => void>()

  function emitChange(): void {
    for (const handler of changeHandlers) {
      try { handler() } catch { /* One observer cannot keep the others from hearing of a change. */ }
    }
  }
  repository.onChange(emitChange)

  function emitAuth(hostId: HostId, state: AuthState): void {
    for (const handler of authHandlers) {
      try { handler(hostId, state) } catch { /* As HostSession does for its own observers. */ }
    }
  }

  /** Forgets an entry; its observer goes with it. */
  function retire(hostId: HostId, entry: Live): void {
    entry.unsubscribe?.()
    if (live.get(hostId) === entry) live.delete(hostId)
  }

  function entryFor(hostId: HostId): Live {
    const existing = live.get(hostId)
    if (existing) return existing
    const entry: Live = {
      busy: 0,
      stale: false,
      session: repository.config(hostId).then(config => {
        const built = new HostSession(config, { ...adapters, secretStore: secrets })
        // A session dropped while its config was loading is never observed.
        if (live.get(hostId) === entry) entry.unsubscribe = built.onAuthState(state => emitAuth(hostId, state))
        return built
      })
    }
    live.set(hostId, entry)
    // A failed build (unknown host, missing header value) is not cached; the next call retries.
    entry.session.catch(() => { if (live.get(hostId) === entry) live.delete(hostId) })
    return entry
  }

  /**
   * Runs one HostApi call. A stale session keeps serving until it is idle: two sessions for one
   * host would each hold their own view of the stored AuthSession, and a sign-in that finished on
   * the old one would reach neither the new one nor onAuthState.
   */
  async function call<T>(hostId: HostId, work: (current: HostSession) => Promise<T>): Promise<T> {
    await requireInstall()
    const entry = entryFor(hostId)
    entry.busy += 1
    try {
      return await work(await entry.session)
    } finally {
      entry.busy -= 1
      if (entry.stale && entry.busy === 0) retire(hostId, entry)
    }
  }

  /** After an edit that keeps the URL: rebuild from the new configuration once nothing is under way. */
  function markStale(hostId: HostId): void {
    const entry = live.get(hostId)
    if (!entry) return
    entry.stale = true
    if (entry.busy === 0) retire(hostId, entry)
  }

  /**
   * Aborts a host's sign-in, clears its stored session and forgets its live session, so a flow
   * that finishes later cannot store a token for a URL or host that is gone.
   */
  async function signOutAndDrop(hostId: HostId): Promise<void> {
    const entry = live.get(hostId)
    if (!entry) return
    try { await (await entry.session).signOut() } catch { /* Nothing was loaded, or the store is gone. */ }
    retire(hostId, entry)
  }

  const hostApi = (hostId: HostId): HostApi => ({
    status: () => call(hostId, current => current.status()),
    providers: () => call(hostId, current => current.providers()),
    authState: () => call(hostId, current => current.authState()),
    signInWithBrowser: provider => call(hostId, current => current.signInWithBrowser(provider)),
    signInWithToken: token => call(hostId, current => current.signInWithToken(token)),
    cancelSignIn: () => call(hostId, current => current.cancelSignIn()),
    signOut: () => call(hostId, async current => {
      await current.signOut()
      // Design 0004 §11: after the sign-in is gone, its drafts and offline copies go too.
      await repository.clearHostData(hostId)
    }),
    mintTicket: () => call(hostId, current => current.mintTicket()),
    request: (method, path, body) => call(hostId, current => current.request(method, path, body)),
    socketPrep: () => call(hostId, current => current.socketPrep())
  })

  return {
    hosts: {
      async list() {
        await requireInstall()
        return repository.list()
      },
      onChange(handler) {
        changeHandlers.add(handler)
        return () => { changeHandlers.delete(handler) }
      },
      async add(draft) {
        await requireInstall()
        return repository.add(draft)
      },
      async update(id, draft) {
        await requireInstall()
        const valid = validateDraft(draft)
        const current = (await repository.list()).find(host => host.id === id)
        if (!current) throw new DataError('unknownHost')
        // A new URL aborts any sign-in first, so no token issued by the old host can be stored.
        if (current.baseUrl !== valid.baseUrl) await signOutAndDrop(id)
        const { baseUrlChanged } = await repository.updateHost(id, valid)
        if (baseUrlChanged) {
          // A call that started meanwhile may have built a session from the old configuration, and
          // begun a sign-in whose token must not outlive the old URL.
          await signOutAndDrop(id)
          // The stored session went with the old URL, whether or not a live session reported it.
          emitAuth(id, { kind: 'signedOut' })
          // Design 0004 §11: the changed URL clears drafts and offline copies as a sign-out does.
          await repository.clearHostData(id)
        } else {
          markStale(id)
        }
      },
      async remove(id) {
        await requireInstall()
        await signOutAndDrop(id)
        await repository.remove(id)
        // As for update: no sign-in that began meanwhile may store a token for a removed host.
        await signOutAndDrop(id)
      },
      async markUsed(id) {
        await requireInstall()
        return repository.markUsed(id)
      }
    },
    sessions: {
      cached: hostId => cache.cached(hostId),
      store: (hostId, list) => cache.store(hostId, list)
    },
    offline: {
      get: (hostId, sessionId) => offlineStore.get(hostId, sessionId),
      put: copy => offlineStore.put(copy),
      touch: (hostId, sessionId, openedAt) => offlineStore.touch(hostId, sessionId, openedAt),
      list: hostId => offlineStore.list(hostId),
      delete: (hostId, sessionId) => offlineStore.delete(hostId, sessionId)
    },
    host: hostApi,
    onAuthState(handler) {
      authHandlers.add(handler)
      return () => { authHandlers.delete(handler) }
    },
    secretsPersist: async () => options.secretsPersist,
    async reset() {
      for (const hostId of [...live.keys()]) await signOutAndDrop(hostId)
      await repository.reset()
      for (const hostId of [...live.keys()]) await signOutAndDrop(hostId)
    },
    drafts
  }
}
