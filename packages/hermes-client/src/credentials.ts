// Design 0001 §4.4–§4.6. Trusted-runtime only; no token is part of observable auth state.
import type { HttpTransport, SecretStore } from './adapters'
import { parseIdentity, parseStoredSession, parseTokenResponse, serializeSession } from './auth-session'
import type { AuthSession, AuthState, Identity } from './auth-types'
import type { HostConfig } from './config'
import { HermesError } from './errors'
import { publicResponse } from './public-response'
import { type HostRequest, hostUrl, sendRequest } from './request'
import type { Secret } from './secret'

export const REFRESH_EARLY_MS = 60_000
const expired = () => new HermesError({ kind: 'sessionExpired' })
export const signInFailed = () => new HermesError({ kind: 'signInFailed' })
const storageFailed = () => new HermesError({ kind: 'unreachable', cause: 'credential storage failed' })
const is401 = (error: unknown) => error instanceof HermesError &&
  (error.detail.kind === 'unauthorized' || error.detail.kind === 'sessionExpired')

export class Credentials {
  readonly #key: string
  readonly #config: HostConfig
  readonly #transport: HttpTransport
  readonly #store: SecretStore
  #session: AuthSession | undefined
  #state: AuthState = { kind: 'signedOut' }
  #loaded: Promise<void> | undefined
  #queue: Promise<unknown> = Promise.resolve()
  #generation = 0
  #refresh: { session: AuthSession; promise: Promise<Secret> } | undefined
  readonly #handlers = new Set<(state: AuthState) => void>()

  constructor(
    config: HostConfig,
    transport: HttpTransport,
    store: SecretStore
  ) {
    this.#key = `hermes.auth.${config.id}`
    this.#config = config
    this.#transport = transport
    this.#store = store
  }

  async authState(): Promise<AuthState> {
    await this.#load()
    return this.#snapshot()
  }

  onAuthState(handler: (state: AuthState) => void): () => void {
    this.#handlers.add(handler)
    return () => { this.#handlers.delete(handler) }
  }

  async bearer(): Promise<Secret> {
    await this.#load()
    const session = this.#session
    if (!session) throw expired()
    if (session.method === 'browser' && session.expiresAt !== undefined &&
        session.expiresAt <= Date.now() + REFRESH_EARLY_MS) return this.#renew(session)
    return session.accessToken
  }

  /** Trusted-runtime only: deployment tokens may be the socket's last-resort credential (§5.2). */
  async sessionToken(): Promise<Secret | undefined> {
    await this.#load()
    return this.#session?.method === 'sessionToken' ? this.#session.accessToken : undefined
  }

  /** The token that failed is compared again, so late 401s reuse a token already rotated. */
  async refresh(rejected: Secret): Promise<Secret> {
    await this.#load()
    const session = this.#session
    if (!session) throw expired()
    if (session.accessToken !== rejected) return this.bearer()
    return this.#renew(session)
  }

  /** One refresh and one retry, even when the response explicitly says session_expired. */
  async request(
    request: Omit<HostRequest, 'bearer'>,
    options: { redactResponse?: boolean } = {}
  ): Promise<unknown> {
    hostUrl(this.#config, request.path)
    const bearer = await this.bearer()
    const secrets = [
      ...this.#config.customHeaders.map(header => header.value),
      bearer, ...(this.#session?.refreshToken ? [this.#session.refreshToken] : [])
    ]
    const expose = (body: unknown) => options.redactResponse ? publicResponse(body, secrets) : body
    try {
      return expose(await sendRequest(this.#transport, this.#config, { ...request, bearer }))
    } catch (error) {
      if (!is401(error)) throw error
    }
    const retryBearer = await this.refresh(bearer)
    secrets.push(retryBearer, ...(this.#session?.refreshToken ? [this.#session.refreshToken] : []))
    try {
      return expose(await sendRequest(this.#transport, this.#config, { ...request, bearer: retryBearer }))
    } catch (error) {
      if (!is401(error)) throw error
      if (this.#session?.accessToken === retryBearer) await this.#clear('expired')
      throw expired()
    }
  }

  /** Save first, then confirm /me; a failed candidate is removed, never reported signedIn. */
  async signIn(session: AuthSession, signal?: AbortSignal): Promise<Identity> {
    await this.#load()
    // Changing accounts requires explicit sign-out; a candidate cannot replace a working session.
    if (signal?.aborted || this.#session) throw signInFailed()
    const generation = ++this.#generation
    const current = () => generation === this.#generation && !signal?.aborted
    try {
      await this.#write(() => current() ? this.#store.set(this.#key, serializeSession(session)) : Promise.resolve())
      if (!current()) throw signInFailed()
      const identity = parseIdentity(await sendRequest(this.#transport, this.#config, {
        method: 'GET', path: '/api/auth/me', bearer: session.accessToken, signal
      }))
      if (!current()) throw signInFailed()
      const confirmed = { ...session, provider: identity.provider, userId: identity.userId }
      await this.#write(() => current() ? this.#store.set(this.#key, serializeSession(confirmed)) : Promise.resolve())
      if (!current()) throw signInFailed()
      // Only confirmed credentials may be handed out by bearer() or request().
      this.#session = confirmed
      this.#publish({ kind: 'signedIn', identity })
      return identity
    } catch (error) {
      if (generation === this.#generation) {
        // An aborted candidate must be removed without replacing the prior public auth state.
        if (signal?.aborted) await this.#write(() => this.#store.delete(this.#key))
        else await this.#clear('signedOut')
      }
      if (is401(error)) throw expired()
      throw error instanceof HermesError ? error : signInFailed()
    }
  }

  async signOut(): Promise<void> {
    await this.#load()
    await this.#clear('signedOut')
  }

  #load(): Promise<void> {
    this.#loaded ??= this.#write(async () => {
      let raw: string | null
      try { raw = await this.#store.get(this.#key) } catch {
        await this.#store.delete(this.#key)
        return
      }
      if (raw === null) return
      const session = parseStoredSession(raw)
      if (!session) {
        await this.#store.delete(this.#key)
        return
      }
      this.#session = session
      // A display name is optional. /me supplies it on sign-in; it is never stored with secrets.
      this.#publish({ kind: 'signedIn', identity: {
        userId: session.userId ?? 'local', provider: session.provider ?? session.method
      } })
    }).catch((error: unknown) => {
      // A transient read/cleanup failure must not poison every later auth operation.
      this.#loaded = undefined
      throw error
    })
    return this.#loaded
  }

  #renew(session: AuthSession): Promise<Secret> {
    if (this.#refresh?.session === session) return this.#refresh.promise
    const promise = this.#rotate(session)
    this.#refresh = { session, promise }
    void promise.finally(() => {
      if (this.#refresh?.promise === promise) this.#refresh = undefined
    }).catch(() => {})
    return promise
  }

  async #rotate(session: AuthSession): Promise<Secret> {
    const generation = this.#generation
    if (session.method === 'sessionToken' || !session.refreshToken) {
      await this.#clear('expired')
      throw expired()
    }
    let next: AuthSession
    try {
      next = parseTokenResponse(await sendRequest(this.#transport, this.#config, {
        method: 'POST', path: '/auth/native/refresh',
        body: { refresh_token: session.refreshToken.reveal(), provider: session.provider ?? '' },
        secrets: [session.accessToken, session.refreshToken]
      }))
    } catch (error) {
      if (generation !== this.#generation) throw expired()
      if (is401(error)) {
        await this.#clear('signedOut')
        throw expired()
      }
      if (error instanceof HermesError && error.detail.kind === 'server' && error.detail.status === 503) {
        throw new HermesError({ kind: 'unreachable', cause: 'sign-in provider unavailable' })
      }
      throw error
    }
    if (generation !== this.#generation) throw expired()
    await this.#write(() => generation === this.#generation
      ? this.#store.set(this.#key, serializeSession(next)) : Promise.resolve())
    if (generation !== this.#generation) throw expired()
    this.#session = next
    return next.accessToken
  }

  async #clear(kind: 'signedOut' | 'expired'): Promise<void> {
    ++this.#generation
    this.#session = undefined
    this.#publish({ kind })
    await this.#write(() => this.#store.delete(this.#key))
  }

  #write<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(work).catch(() => { throw storageFailed() })
    this.#queue = result.catch(() => {})
    return result
  }

  #snapshot(): AuthState {
    return this.#state.kind === 'signedIn'
      ? { kind: 'signedIn', identity: { ...this.#state.identity } } : { ...this.#state }
  }

  #publish(state: AuthState): void {
    this.#state = state
    for (const handler of this.#handlers) {
      // Observers cannot break credential persistence or prevent other observers seeing sign-out.
      try { handler(this.#snapshot()) } catch { /* No observer exceptions (or their secrets) escape. */ }
    }
  }
}
