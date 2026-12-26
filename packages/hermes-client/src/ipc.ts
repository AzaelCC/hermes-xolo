// Design 0001 §7: Electron is supplied by the apps; this bridge only passes plain data.
import type { HostId } from './config'
import { HermesError, type HermesErrorDetail } from './errors'
import type { HostApi } from './host-api'
import { type HostFileReason, type HostFileResult, type HostFiles, isHostFileReason } from './host-files'

export type { HostApi } from './host-api'
export { HermesError, type HermesErrorDetail } from './errors'

/**
 * One answer. `Failure` is a caller's own failure shape, which its proxy reads before HostApi's
 * `HermesErrorDetail`; without one, every failure is a `HermesErrorDetail`.
 */
export type HostApiReply<Failure = never> =
  | { ok: true; value: unknown }
  | { ok: false; error: HermesErrorDetail | Failure }

/** Main's adapter validates the sender before calling this handler. */
export type HostApiHandler<Failure = never> =
  (hostId: unknown, method: unknown, args: unknown) => Promise<HostApiReply<Failure>>
export type HostApiHandle<Failure = never> = (handler: HostApiHandler<Failure>) => void
export type HostApiInvoke = (hostId: HostId, method: keyof HostApi, args: unknown[]) => Promise<unknown>
/** The sessions served, by host id: a Map, or a lookup that builds them on demand (AppApi.host). */
export type HostApiSessions = Pick<ReadonlyMap<HostId, HostApi>, 'get'>

/**
 * Registers one handler; the app owns its IPC channel, sender checks and teardown.
 *
 * `unrecognised` maps a failure `HermesErrorDetail` cannot describe, in the caller's own failure
 * shape (such as @xolo/data's `DataError` kind); it returns `undefined` for anything it does not
 * know. Without the hook, such a failure crosses as `unreachable`.
 */
export function serveHostApi<Failure = never>(
  handle: HostApiHandle<Failure>,
  sessions: HostApiSessions,
  unrecognised?: (error: unknown) => Failure | undefined
): void {
  handle(async (hostId, method, args) => {
    try {
      if (typeof hostId !== 'string' || !Array.isArray(args)) throw invalidCall()
      const session = sessions.get(hostId)
      if (!session) throw new HermesError({ kind: 'notConnected' })
      return { ok: true, value: await dispatch(session, method, args) }
    } catch (error) {
      // Never let Electron serialize an Error: it loses the detail and may expose its message.
      return {
        ok: false,
        error: error instanceof HermesError
          ? error.detail
          : unrecognised?.(error) ?? { kind: 'unreachable', cause: 'Host API call failed' }
      }
    }
  })
}

async function dispatch(session: HostApi, method: unknown, args: unknown[]): Promise<unknown> {
  // Explicit dispatch keeps HostSession's trusted-only methods and Object's prototype off IPC.
  switch (method) {
    case 'status':
    case 'providers':
    case 'authState':
    case 'cancelSignIn':
    case 'signOut':
    case 'mintTicket':
      if (args.length !== 0) throw invalidCall()
      return session[method]()
    case 'socketPrep': {
      if (args.length !== 0) throw invalidCall()
      const prep = await session.socketPrep()
      // Fail closed if main accidentally supplies a mobile session that returns secret headers.
      if (Object.keys(prep.headers).length !== 0) {
        throw new HermesError({ kind: 'malformed', detail: 'Socket headers must be registered in the trusted runtime' })
      }
      return prep
    }
    case 'signInWithBrowser':
      if (args.length > 1 || (args[0] !== undefined && typeof args[0] !== 'string')) throw invalidCall()
      return session.signInWithBrowser(args[0])
    case 'signInWithToken':
      if (args.length !== 1 || typeof args[0] !== 'string') throw invalidCall()
      return session.signInWithToken(args[0])
    case 'request': {
      const [verb, path, body] = args
      if (args.length < 2 || args.length > 3 || typeof path !== 'string'
        || (verb !== 'GET' && verb !== 'POST' && verb !== 'PUT' && verb !== 'PATCH' && verb !== 'DELETE')) throw invalidCall()
      return session.request(verb, path, body)
    }
    default:
      throw invalidCall()
  }
}

function invalidCall(): HermesError {
  return new HermesError({ kind: 'malformed', detail: 'Invalid HostApi call' })
}

function invalidReply(): HermesError {
  return new HermesError({ kind: 'malformed', detail: 'Invalid HostApi IPC reply' })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readErrorDetail(value: unknown): HermesErrorDetail {
  if (!isRecord(value)) throw invalidReply()
  switch (value.kind) {
    case 'cleartextRefused':
    case 'signInAborted':
    case 'signInFailed':
    case 'unauthorized':
    case 'sessionExpired':
    case 'notConnected':
    case 'timeout':
    case 'invalidPath':
      return { kind: value.kind }
    case 'unreachable':
    case 'tls':
      if (typeof value.cause === 'string') return { kind: value.kind, cause: value.cause }
      break
    case 'rateLimited':
      if (value.retryAfterMs === undefined) return { kind: 'rateLimited' }
      if (typeof value.retryAfterMs === 'number' && Number.isFinite(value.retryAfterMs)) {
        return { kind: 'rateLimited', retryAfterMs: value.retryAfterMs }
      }
      break
    case 'server':
    case 'unexpected':
      if (typeof value.status === 'number' && Number.isFinite(value.status)) {
        if (value.code === undefined) return { kind: value.kind, status: value.status }
        if (typeof value.code === 'string') return { kind: value.kind, status: value.status, code: value.code }
      }
      break
    case 'malformed':
      if (typeof value.detail === 'string') return { kind: 'malformed', detail: value.detail }
      break
    case 'rpc':
      if (typeof value.code === 'number' && Number.isFinite(value.code) && typeof value.message === 'string') {
        return { kind: 'rpc', code: value.code, message: value.message }
      }
      break
  }
  throw invalidReply()
}

function readReply(value: unknown, readFailure?: HostApiFailureReader): HostApiReply {
  if (!isRecord(value)) throw invalidReply()
  if (value.ok === true && Object.hasOwn(value, 'value')) return { ok: true, value: value.value }
  if (value.ok === false) {
    // A caller whose channel adds its own failure shape (such as @xolo/data's DataError kind)
    // throws it here, before HostApi's detail is read.
    readFailure?.(value.error)
    return { ok: false, error: readErrorDetail(value.error) }
  }
  throw invalidReply()
}

/** Reads a failure a caller's own channel added; it throws the caller's error, or returns. */
export type HostApiFailureReader = (failure: unknown) => void

export function createHostApiProxy(
  invoke: HostApiInvoke, hostId: HostId, readFailure?: HostApiFailureReader
): HostApi {
  async function call<Method extends keyof HostApi>(
    method: Method, args: Parameters<HostApi[Method]>
  ): Promise<Awaited<ReturnType<HostApi[Method]>>> {
    let received: unknown
    try {
      received = await invoke(hostId, method, args)
    } catch {
      // Channel failures are untrusted too; never propagate an Electron error or stack.
      throw new HermesError({ kind: 'unreachable', cause: 'Host API IPC failed' })
    }
    const reply = readReply(received, readFailure)
    if (!reply.ok) throw new HermesError(reply.error)
    // The matching server dispatches this exact HostApi method; IPC erases its return type.
    return reply.value as Awaited<ReturnType<HostApi[Method]>>
  }

  return {
    status: () => call('status', []),
    providers: () => call('providers', []),
    authState: () => call('authState', []),
    signInWithBrowser: provider => call('signInWithBrowser', provider === undefined ? [] : [provider]),
    signInWithToken: token => call('signInWithToken', [token]),
    cancelSignIn: () => call('cancelSignIn', []),
    signOut: () => call('signOut', []),
    mintTicket: () => call('mintTicket', []),
    request: (method, path, body) => call('request', body === undefined ? [method, path] : [method, path, body]),
    socketPrep: () => call('socketPrep', [])
  }
}

/** One HostFiles answer; the same plain shape as a HostApi call (design 0005 §8.1). */
export type HostFilesReply = HostApiReply
/** Main's adapter validates the sender before calling this handler, as `serveHostApi` does. */
export type HostFilesHandler = (hostId: unknown, method: unknown, args: unknown) => Promise<HostFilesReply>
export type HostFilesHandle = (handler: HostFilesHandler) => void
export type HostFilesInvoke = (hostId: HostId, method: keyof HostFiles, args: unknown[]) => Promise<unknown>
/**
 * The HostFiles served, by host id: a Map, or a lookup that builds them on demand. A lookup may be
 * asynchronous, as main's is: it checks that the host exists before building one.
 */
export interface HostFilesSessions {
  get(hostId: HostId): HostFiles | undefined | Promise<HostFiles | undefined>
}

/**
 * Registers one handler that answers HostFiles calls by host id. Every argument is checked here,
 * as on HostApi's route: the renderer is agent-written content's neighbour, not trusted input.
 */
export function serveHostFiles(handle: HostFilesHandle, files: HostFilesSessions): void {
  handle(async (hostId, method, args) => {
    try {
      if (typeof hostId !== 'string' || !Array.isArray(args)) throw invalidHostFilesCall()
      // Check the call before the host lookup, so a malformed one builds nothing in main.
      const call = readHostFilesCall(method, args)
      const target = await files.get(hostId)
      if (!target) throw new HermesError({ kind: 'notConnected' })
      return { ok: true, value: await target[call.method](call.value) }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof HermesError
          ? error.detail
          : { kind: 'unreachable', cause: 'Host files call failed' }
      }
    }
  })
}

/** Explicit dispatch keeps anything but these methods, and Object's prototype, off IPC. */
function readHostFilesCall(
  method: unknown, args: unknown[]
): { method: 'image' | 'file' | 'proxiedImage'; value: string } {
  switch (method) {
    case 'image':
    case 'file':
    case 'proxiedImage': {
      const [value] = args
      if (args.length !== 1 || typeof value !== 'string' || value === '') throw invalidHostFilesCall()
      return { method, value }
    }
    default:
      throw invalidHostFilesCall()
  }
}

function invalidHostFilesCall(): HermesError {
  return new HermesError({ kind: 'malformed', detail: 'Invalid HostFiles call' })
}

/** The renderer's HostFiles: every call goes to main through the bridge. */
export function createHostFilesProxy(invoke: HostFilesInvoke, hostId: HostId): HostFiles {
  async function call(method: keyof HostFiles, args: unknown[]): Promise<HostFileResult> {
    let received: unknown
    try {
      received = await invoke(hostId, method, args)
    } catch {
      // A failed channel is untrusted too: never propagate an Electron error or stack, and answer
      // as HostFiles answers every other failure, with a result the transcript can show.
      return { ok: false, reason: 'offline' }
    }
    let reply: HostApiReply
    try {
      reply = readReply(received)
    } catch {
      return { ok: false, reason: 'failed' }
    }
    if (!reply.ok) return { ok: false, reason: reasonOfDetail(reply.error) }
    try {
      return readHostFileResult(reply.value)
    } catch {
      return { ok: false, reason: 'failed' }
    }
  }

  return {
    image: path => call('image', [path]),
    file: path => call('file', [path]),
    proxiedImage: url => call('proxiedImage', [url])
  }
}

/** Design 0005 §8.1's reasons for an error main answered with. */
function reasonOfDetail(detail: HermesErrorDetail): HostFileReason {
  return detail.kind === 'notConnected' || detail.kind === 'unreachable' ? 'offline' : 'failed'
}

/** Rebuilds a result field by field, so nothing but HostFileData can ride in from the channel. */
function readHostFileResult(value: unknown): HostFileResult {
  if (!isRecord(value)) throw invalidReply()
  if (value.ok === true) {
    if (typeof value.dataUrl === 'string' && value.dataUrl.startsWith('data:') &&
        typeof value.name === 'string' && typeof value.mimeType === 'string' &&
        typeof value.size === 'number' && Number.isFinite(value.size) && value.size >= 0) {
      return {
        ok: true, dataUrl: value.dataUrl, name: value.name, mimeType: value.mimeType, size: value.size
      }
    }
    throw invalidReply()
  }
  if (value.ok === false && isHostFileReason(value.reason)) return { ok: false, reason: value.reason }
  throw invalidReply()
}
