// Design 0001 §2–§5: the trusted runtime's view of one host and its JSON API.

import type { BrowserLauncher, HttpTransport, LoopbackReceiver, Random, SecretStore } from './adapters'
import type { AuthState, Identity } from './auth-types'
import { signInWithBrowser } from './browser-sign-in'
import { Credentials, signInFailed } from './credentials'
import type { HostConfig } from './config'
import { HermesError } from './errors'
import type { GatewayTicket, HostApi, SocketPrep } from './host-api'
import { type HostStatus, type Provider, parseProviders, parseStatus } from './public-endpoints'
import { type HttpMethod, checkPath, customHeaders, hostUrl, sendRequest } from './request'
import { Secret } from './secret'
import { Tickets } from './tickets'

export interface HostSessionAdapters {
  transport: HttpTransport
  /** Required for authentication; public endpoints can be used without a secret store. */
  secretStore?: SecretStore
  receiver?: LoopbackReceiver
  browser?: BrowserLauncher
  random?: Random
  /** Desktop main: register upgrade headers by socket URL prefix before the renderer dials. */
  registerSocketHeaders?: (urlPrefix: string, headers: Record<string, string>) => void | Promise<void>
}

interface PendingSignIn {
  controller: AbortController
  cancelled: boolean
  result: Promise<Identity>
}

export class HostSession implements HostApi {
  readonly #config: HostConfig
  readonly #transport: HttpTransport
  readonly #adapters: HostSessionAdapters
  readonly #credentials: Credentials | undefined
  readonly #tickets: Tickets | undefined
  #signIn: PendingSignIn | undefined

  constructor(config: HostConfig, adapters: HostSessionAdapters) {
    this.#config = config
    this.#transport = adapters.transport
    this.#adapters = adapters
    if (adapters.secretStore) {
      this.#credentials = new Credentials(config, adapters.transport, adapters.secretStore)
      this.#tickets = new Tickets(config, adapters.transport, this.#credentials)
    }
  }

  /** `GET /api/status`: reachability and version. */
  async status(): Promise<HostStatus> {
    return parseStatus(await sendRequest(this.#transport, this.#config, { method: 'GET', path: '/api/status' }))
  }

  /** `GET /api/auth/providers`. A 503 (no provider registered) is `server`. */
  async providers(): Promise<Provider[]> {
    const request = { method: 'GET', path: '/api/auth/providers' } as const
    // Browser-provider discovery is public on gated hosts; the private deployment-token
    // listener requires a bearer even for this route (confirmed by the live suite).
    const signedIn = (await this.#credentials?.authState())?.kind === 'signedIn'
    return parseProviders(await (signedIn
      ? this.#auth().request(request, { redactResponse: true })
      : sendRequest(this.#transport, this.#config, request)))
  }

  authState(): Promise<AuthState> {
    return this.#credentials?.authState() ?? Promise.resolve({ kind: 'signedOut' })
  }

  onAuthState(handler: (state: AuthState) => void): () => void {
    return this.#credentials?.onAuthState(handler) ?? (() => {})
  }

  signInWithToken(token: string): Promise<Identity> {
    return this.#runSignIn(signal => {
      if (token === '') throw signInFailed()
      return this.#auth().signIn({ method: 'sessionToken', accessToken: new Secret(token) }, signal)
    })
  }

  signInWithBrowser(provider?: string, signal?: AbortSignal): Promise<Identity> {
    return this.#runSignIn((flowSignal, cancelled) => {
      const { receiver, browser, random } = this.#adapters
      if (!receiver || !browser || !random) throw signInFailed()
      const credentials = this.#auth()
      return signInWithBrowser(this.#config, { transport: this.#transport, receiver, browser, random },
        credentials, provider, flowSignal, cancelled)
    }, signal)
  }

  async cancelSignIn(): Promise<void> {
    const signIn = this.#signIn
    if (!signIn) return
    signIn.cancelled = true
    signIn.controller.abort()
    await signIn.result.catch(() => { /* The original caller receives the rejection. */ })
  }

  /**
   * Local only. The app's connections store hears the sign-out from `AppApi.onAuthState` and closes
   * the host's connection (design 0002 §7.5); this session does not touch it.
   */
  async signOut(): Promise<void> {
    this.#signIn?.controller.abort()
    await this.#credentials?.signOut()
  }

  mintTicket(): Promise<GatewayTicket> {
    if (!this.#tickets) return Promise.reject(signInFailed())
    return this.#tickets.mint()
  }

  async request(method: HttpMethod, path: string, body?: unknown): Promise<unknown> {
    // Validate before even loading credentials, including when the caller is signed out.
    checkPath(path)
    return this.#auth().request({ method, path, body }, { redactResponse: true })
  }

  async socketPrep(): Promise<SocketPrep> {
    // hostUrl applies the same cleartext gate before any credential is revealed.
    const url = new URL(hostUrl(this.#config, '/api/ws'))
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const urlPrefix = url.href
    if (this.#config.profile !== undefined) url.searchParams.set('profile', this.#config.profile)
    const token = await this.#tickets?.socketToken()
    if (token) url.searchParams.set('token', token.reveal())
    const headers = customHeaders(this.#config)
    if (this.#adapters.registerSocketHeaders) {
      try {
        await this.#adapters.registerSocketHeaders(urlPrefix, headers)
      } catch {
        throw new HermesError({ kind: 'unreachable', cause: 'Socket header registration failed' })
      }
      return { url: url.href, headers: {} }
    }
    return { url: url.href, headers }
  }

  #auth(): Credentials {
    if (!this.#credentials) throw signInFailed()
    return this.#credentials
  }

  #runSignIn(
    work: (signal: AbortSignal, cancelled: () => boolean) => Promise<Identity>,
    external?: AbortSignal
  ): Promise<Identity> {
    if (this.#signIn) return Promise.reject(signInFailed())
    const controller = new AbortController()
    const abort = () => controller.abort()
    external?.addEventListener('abort', abort, { once: true })
    if (external?.aborted) abort()
    const signIn: PendingSignIn = {
      controller,
      cancelled: false,
      result: Promise.resolve().then(async () => {
        try {
          if (controller.signal.aborted) throw signInFailed()
          return await work(controller.signal, () => signIn.cancelled)
        } catch (error) {
          if (signIn.cancelled) throw new HermesError({ kind: 'signInAborted' })
          throw error
        } finally {
          external?.removeEventListener('abort', abort)
          this.#signIn = undefined
        }
      })
    }
    this.#signIn = signIn
    return signIn.result
  }
}
