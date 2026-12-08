// Design 0001 §2–§4: the trusted runtime's view of one host. Tickets join it in §5.

import type { BrowserLauncher, HttpTransport, LoopbackReceiver, Random, SecretStore } from './adapters'
import type { AuthState, Identity } from './auth-types'
import { signInWithBrowser } from './browser-sign-in'
import { Credentials, signInFailed } from './credentials'
import type { HostConfig } from './config'
import { type HostStatus, type Provider, parseProviders, parseStatus } from './public-endpoints'
import { sendRequest } from './request'
import { Secret } from './secret'

export interface HostSessionAdapters {
  transport: HttpTransport
  /** Required for authentication; public endpoints can be used without a secret store. */
  secretStore?: SecretStore
  receiver?: LoopbackReceiver
  browser?: BrowserLauncher
  random?: Random
}

export class HostSession {
  readonly #config: HostConfig
  readonly #transport: HttpTransport
  readonly #adapters: HostSessionAdapters
  readonly #credentials: Credentials | undefined
  #signIn: AbortController | undefined

  constructor(config: HostConfig, adapters: HostSessionAdapters) {
    this.#config = config
    this.#transport = adapters.transport
    this.#adapters = adapters
    if (adapters.secretStore) this.#credentials = new Credentials(config, adapters.transport, adapters.secretStore)
  }

  /** `GET /api/status`: reachability and version. */
  async status(): Promise<HostStatus> {
    return parseStatus(await sendRequest(this.#transport, this.#config, { method: 'GET', path: '/api/status' }))
  }

  /** `GET /api/auth/providers`. A 503 (no provider registered) is `server`. */
  async providers(): Promise<Provider[]> {
    return parseProviders(
      await sendRequest(this.#transport, this.#config, { method: 'GET', path: '/api/auth/providers' })
    )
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
    return this.#runSignIn(flowSignal => {
      const { receiver, browser, random } = this.#adapters
      if (!receiver || !browser || !random) throw signInFailed()
      const credentials = this.#auth()
      return signInWithBrowser(this.#config, { transport: this.#transport, receiver, browser, random },
        credentials, provider, flowSignal)
    }, signal)
  }

  /** Local only. GatewayConnection subscribes to auth changes and stops on signedOut (§6). */
  async signOut(): Promise<void> {
    this.#signIn?.abort()
    await this.#credentials?.signOut()
  }

  #auth(): Credentials {
    if (!this.#credentials) throw signInFailed()
    return this.#credentials
  }

  async #runSignIn(work: (signal: AbortSignal) => Promise<Identity>, external?: AbortSignal): Promise<Identity> {
    if (this.#signIn) throw signInFailed()
    const controller = new AbortController()
    const abort = () => controller.abort()
    external?.addEventListener('abort', abort, { once: true })
    if (external?.aborted) abort()
    this.#signIn = controller
    try {
      if (controller.signal.aborted) throw signInFailed()
      return await work(controller.signal)
    } finally {
      external?.removeEventListener('abort', abort)
      if (this.#signIn === controller) this.#signIn = undefined
    }
  }
}
