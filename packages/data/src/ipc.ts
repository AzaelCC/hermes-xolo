// Design 0002 §6 over design 0001 §7's bridge: on desktop the AppApi lives in Electron main and the
// renderer reaches it through the preload. Electron is supplied by the desktop app; this module only
// shapes and checks what crosses, which is plain data, never a secret read back out of main.
import type { AuthState, HostApi, HostId } from '@xolo/hermes-client/host'
import { createHostApiProxy, serveHostApi, type HostApiHandler } from '@xolo/hermes-client/ipc'
import type { AppApi } from './app-api'
import { isSessionId } from './drafts'
import { DataError, isDataErrorKind, type DataErrorKind } from './errors'
import type { HostDraft } from './hosts'
import { MAX_DRAFT_CHARS, sessionListSchema, type SessionListDocument } from './model'
import {
  fitOfflineTranscript,
  MAX_OFFLINE_COPY_BYTES,
  MAX_OFFLINE_ROWS,
  offlineTranscriptBytes,
  validateOfflineTranscript,
  type OfflineTranscript
} from './offline'
import { isRecord } from './schema'

/**
 * Every call that crosses. `host` carries one HostApi call: `[hostId, method, args]`; `files`
 * carries one HostFiles call the same way (design 0005 §8.1).
 */
export type AppApiMethod =
  | 'hosts.list'
  | 'hosts.add'
  | 'hosts.update'
  | 'hosts.remove'
  | 'hosts.markUsed'
  | 'sessions.cached'
  | 'sessions.store'
  | 'offline.get'
  | 'offline.put'
  | 'offline.touch'
  | 'offline.list'
  | 'offline.delete'
  | 'drafts.get'
  | 'drafts.set'
  | 'drafts.delete'
  | 'secretsPersist'
  | 'reset'
  | 'host'
  | 'files'

/** What the renderer needs to rebuild an AppApi; the events are those main sends. */
export interface AppApiBridge {
  invoke(method: AppApiMethod, args: unknown[]): Promise<unknown>
  onChange(handler: () => void): () => void
  onAuthState(handler: (hostId: unknown, state: unknown) => void): () => void
}

/** `window.xoloDesktop`: everything the desktop preload exposes, and nothing more. */
export interface DesktopBridge extends AppApiBridge {
  /** Node's `process.platform`; the platform is never read from the user agent (AGENTS.md). */
  platform: string
  /** `powerMonitor`'s `resume`: the machine woke from sleep (design 0002 §7.5). */
  onResume(handler: () => void): () => void
  /**
   * Registers an untrusted `::preview` page with main and returns the `xolo-preview://` URL that
   * serves it (design 0005 §6.7). Main refuses anything but HTML of at most 2 MB.
   */
  registerPreview(html: string): Promise<string>
  /** Stops serving a preview page. Releasing a URL twice, or one main does not know, is harmless. */
  releasePreview(url: string): Promise<void>
  /** Opens a link in the system's browser or mail app. Main refuses anything `isSafeLink` does. */
  openLink(url: string): Promise<void>
}

export type AppApiReply =
  | { ok: true; value: unknown }
  | { ok: false; error: { kind: DataErrorKind } }

/**
 * A `host` call that failed before it reached a `HostSession`: a `DataError` kind, marked with its
 * origin because `HermesErrorDetail` also has a `kind` (`cleartextRefused` is both).
 */
interface AppApiHostFailure {
  kind: DataErrorKind
  origin: 'data'
}

/** Main's adapter validates the sender before calling this handler. */
export type AppApiHandler = (method: unknown, args: unknown) => Promise<unknown>
export type AppApiHandle = (handler: AppApiHandler) => void

/** How main tells the renderer about changes; the app owns the channels. */
export interface AppApiEvents {
  change(): void
  authState(hostId: HostId, state: AuthState): void
}

/**
 * Registers one handler that answers AppApi calls, and every host's HostApi through `serveHostApi`,
 * and forwards the AppApi's events. Returns the function that stops forwarding them.
 */
export function serveAppApi(handle: AppApiHandle, api: AppApi, events: AppApiEvents): () => void {
  let hostHandler: HostApiHandler<AppApiHostFailure> | undefined
  serveHostApi<AppApiHostFailure>(
    registered => { hostHandler = registered },
    { get: (hostId: HostId): HostApi => api.host(hostId) },
    // A host call that fails with a DataError (unknownHost, missingSecret, …) carries its kind.
    error => error instanceof DataError ? { kind: error.kind, origin: 'data' } : undefined
  )
  handle(async (method, args) => {
    if (method === 'host') {
      // serveHostApi checks the call itself and answers with HostApi's reply, or a DataError kind.
      const [hostId, hostMethod, hostArgs] = Array.isArray(args) && args.length === 3 ? args : []
      if (!hostHandler) throw new Error('serveHostApi registers its handler synchronously')
      return hostHandler(hostId, hostMethod, hostArgs)
    }
    try {
      if (!Array.isArray(args)) throw invalidCall()
      return { ok: true, value: await dispatch(api, method, args) } satisfies AppApiReply
    } catch (error) {
      // Only the kind crosses: never an Error, its message from elsewhere, or its stack.
      return { ok: false, error: { kind: error instanceof DataError ? error.kind : 'storage' } } satisfies AppApiReply
    }
  })
  const stopChange = api.hosts.onChange(() => events.change())
  const stopAuth = api.onAuthState((hostId, state) => events.authState(hostId, plainAuthState(state)))
  return () => {
    stopChange()
    stopAuth()
  }
}

async function dispatch(api: AppApi, method: unknown, args: unknown[]): Promise<unknown> {
  // Explicit dispatch keeps anything but these methods, and Object's prototype, off IPC.
  switch (method) {
    case 'hosts.list':
      arity(args, 0)
      return api.hosts.list()
    case 'hosts.add':
      arity(args, 1)
      return api.hosts.add(readDraft(args[0]))
    case 'hosts.update':
      arity(args, 2)
      return api.hosts.update(readHostId(args[0]), readDraft(args[1]))
    case 'hosts.remove':
      arity(args, 1)
      return api.hosts.remove(readHostId(args[0]))
    case 'hosts.markUsed':
      arity(args, 1)
      return api.hosts.markUsed(readHostId(args[0]))
    case 'sessions.cached':
      arity(args, 1)
      return api.sessions.cached(readHostId(args[0]))
    case 'sessions.store':
      arity(args, 2)
      return api.sessions.store(readHostId(args[0]), readSessionList(args[1]))
    case 'offline.get':
      arity(args, 2)
      return api.offline.get(readHostId(args[0]), readSessionId(args[1]))
    case 'offline.put':
      arity(args, 1)
      return api.offline.put(readOfflineTranscript(args[0]))
    case 'offline.touch':
      arity(args, 3)
      return api.offline.touch(readHostId(args[0]), readSessionId(args[1]), readTimestamp(args[2]))
    case 'offline.list':
      arity(args, 1)
      return api.offline.list(readHostId(args[0]))
    case 'offline.delete':
      arity(args, 2)
      return api.offline.delete(readHostId(args[0]), readSessionId(args[1]))
    case 'drafts.get':
      arity(args, 2)
      return api.drafts.get(readHostId(args[0]), readSessionId(args[1]))
    case 'drafts.set':
      arity(args, 3)
      return api.drafts.set(readHostId(args[0]), readSessionId(args[1]), readDraftText(args[2]))
    case 'drafts.delete':
      arity(args, 2)
      return api.drafts.delete(readHostId(args[0]), readSessionId(args[1]))
    case 'secretsPersist':
      arity(args, 0)
      return api.secretsPersist()
    case 'reset':
      arity(args, 0)
      return api.reset()
    default:
      throw invalidCall()
  }
}

function invalidCall(): DataError {
  return new DataError('ipc')
}

function arity(args: unknown[], count: number): void {
  if (args.length !== count) throw invalidCall()
}

function readHostId(value: unknown): HostId {
  if (typeof value !== 'string') throw invalidCall()
  return value
}

const optionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === 'string'

/** A fresh draft with only HostDraft's fields; the repository then validates their contents. */
function readDraft(value: unknown): HostDraft {
  if (!isRecord(value) || typeof value.baseUrl !== 'string' || typeof value.allowCleartext !== 'boolean' ||
      !optionalString(value.displayName) || !optionalString(value.profile) || !Array.isArray(value.headers)) {
    throw invalidCall()
  }
  const headers = value.headers.map((header: unknown) => {
    if (!isRecord(header) || typeof header.name !== 'string' || typeof header.value !== 'string') throw invalidCall()
    return { name: header.name, value: header.value }
  })
  return {
    baseUrl: value.baseUrl,
    allowCleartext: value.allowCleartext,
    ...(value.displayName === undefined ? {} : { displayName: value.displayName }),
    ...(value.profile === undefined ? {} : { profile: value.profile }),
    headers
  }
}

function readSessionList(value: unknown): SessionListDocument {
  if (!sessionListSchema.isValid(value)) throw new DataError('invalidDocument')
  return value
}

function readSessionId(value: unknown): string {
  if (!isSessionId(value)) throw invalidCall()
  return value
}

function readTimestamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw invalidCall()
  return value
}

function readOfflineTranscript(value: unknown): OfflineTranscript {
  if (isRecord(value)) readSessionId(value.sessionId)
  const copy = validateOfflineTranscript(value)
  if (copy.rows.length > MAX_OFFLINE_ROWS || offlineTranscriptBytes(copy) > MAX_OFFLINE_COPY_BYTES) {
    throw new DataError('invalidDocument')
  }
  return copy
}

function readDraftText(value: unknown): string {
  if (typeof value !== 'string') throw invalidCall()
  if (value.length > MAX_DRAFT_CHARS) throw new DataError('tooLarge')
  return value
}

/** Rebuilt field by field, so nothing but AuthState's own data can ride along. */
function plainAuthState(state: AuthState): AuthState {
  if (state.kind !== 'signedIn') return { kind: state.kind }
  const { userId, displayName, provider } = state.identity
  return { kind: 'signedIn', identity: { userId, provider, ...(displayName === undefined ? {} : { displayName }) } }
}

function readAuthState(value: unknown): AuthState | undefined {
  if (!isRecord(value)) return undefined
  if (value.kind === 'signedOut' || value.kind === 'expired') return { kind: value.kind }
  if (value.kind !== 'signedIn' || !isRecord(value.identity)) return undefined
  const { userId, displayName, provider } = value.identity
  if (typeof userId !== 'string' || typeof provider !== 'string' || !optionalString(displayName)) return undefined
  return { kind: 'signedIn', identity: { userId, provider, ...(displayName === undefined ? {} : { displayName }) } }
}

function readReply(value: unknown): unknown {
  if (isRecord(value) && value.ok === true) return value.value
  if (isRecord(value) && value.ok === false && isRecord(value.error) && isDataErrorKind(value.error.kind)) {
    throw new DataError(value.error.kind)
  }
  throw invalidCall()
}

/** Main tagged a host failure as its own; throw the DataError the mobile runtime throws. */
function readHostFailure(failure: unknown): void {
  if (isRecord(failure) && failure.origin === 'data' && isDataErrorKind(failure.kind)) {
    throw new DataError(failure.kind)
  }
}

/** Fans one bridge subscription out to every handler, so the renderer holds one IPC listener per event. */
function fanOut<Args extends unknown[]>(subscribe: (emit: (...args: Args) => void) => () => void) {
  const handlers = new Set<(...args: Args) => void>()
  let unsubscribe: (() => void) | undefined
  return (handler: (...args: Args) => void): (() => void) => {
    // A handler may be added twice; each registration is its own entry, as in the AppApi itself.
    const entry = (...args: Args) => handler(...args)
    handlers.add(entry)
    unsubscribe ??= subscribe((...args) => {
      for (const current of [...handlers]) {
        try { current(...args) } catch { /* One observer cannot keep the others from hearing. */ }
      }
    })
    return () => {
      handlers.delete(entry)
      if (handlers.size === 0 && unsubscribe) {
        unsubscribe()
        unsubscribe = undefined
      }
    }
  }
}

/** The renderer's AppApi: every call goes to main through the bridge. */
export function createAppApiProxy(bridge: AppApiBridge): AppApi {
  async function call<T>(method: AppApiMethod, args: unknown[]): Promise<T> {
    let received: unknown
    try {
      received = await bridge.invoke(method, args)
    } catch {
      // Channel failures are untrusted too; never propagate an Electron error or stack.
      throw invalidCall()
    }
    // Main dispatches this exact AppApi method; IPC erases its return type.
    return readReply(received) as T
  }

  const onChange = fanOut<[]>(emit => bridge.onChange(() => emit()))
  const onAuthState = fanOut<[HostId, AuthState]>(emit => bridge.onAuthState((hostId, state) => {
    const parsed = readAuthState(state)
    if (typeof hostId === 'string' && parsed) emit(hostId, parsed)
  }))

  return {
    hosts: {
      list: () => call('hosts.list', []),
      onChange,
      add: draft => call('hosts.add', [draft]),
      update: (id, draft) => call('hosts.update', [id, draft]),
      remove: id => call('hosts.remove', [id]),
      markUsed: id => call('hosts.markUsed', [id])
    },
    sessions: {
      cached: hostId => call('sessions.cached', [hostId]),
      store: (hostId, list) => call('sessions.store', [hostId, list])
    },
    offline: {
      get: (hostId, sessionId) => call('offline.get', [hostId, sessionId]),
      put: async copy => call('offline.put', [fitOfflineTranscript(copy)]),
      touch: (hostId, sessionId, openedAt) => call('offline.touch', [hostId, sessionId, openedAt]),
      list: hostId => call('offline.list', [hostId]),
      delete: (hostId, sessionId) => call('offline.delete', [hostId, sessionId])
    },
    drafts: {
      get: (hostId, sessionId) => call('drafts.get', [hostId, sessionId]),
      set: (hostId, sessionId, text) => call('drafts.set', [hostId, sessionId, text]),
      delete: (hostId, sessionId) => call('drafts.delete', [hostId, sessionId])
    },
    host: hostId => createHostApiProxy(
      (id, method, args) => bridge.invoke('host', [id, method, args]),
      hostId,
      readHostFailure
    ),
    onAuthState,
    secretsPersist: () => call('secretsPersist', []),
    reset: () => call('reset', [])
  }
}
