// Design 0001 §2: the trusted runtime's view of one host. This task gives it the public endpoints;
// sign-in, credentials and tickets join it in their tasks.

import type { HttpTransport } from './adapters'
import type { HostConfig } from './config'
import { type HostStatus, type Provider, parseProviders, parseStatus } from './public-endpoints'
import { sendRequest } from './request'

export interface HostSessionAdapters {
  transport: HttpTransport
}

export class HostSession {
  readonly #config: HostConfig
  readonly #transport: HttpTransport

  constructor(config: HostConfig, adapters: HostSessionAdapters) {
    this.#config = config
    this.#transport = adapters.transport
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
}
