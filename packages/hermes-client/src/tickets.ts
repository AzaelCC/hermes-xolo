// Design 0001 §5.2. Wire shape: hermes_cli/web_routers/webapp.py and
// hermes_cli/dashboard_auth/routes.py at the pinned Hermes Agent commit.
import { isRecord } from './auth-session'
import type { HostConfig } from './config'
import type { Credentials } from './credentials'
import { HermesError } from './errors'
import type { GatewayTicket } from './host-api'
import type { HttpTransport } from './adapters'
import { sendRequest } from './request'
import type { Secret } from './secret'

/** One instance per HostSession, which lives for the host's lifetime in the app. */
export class Tickets {
  #webapp = true
  #socketToken: Secret | undefined

  constructor(
    private readonly config: HostConfig,
    private readonly transport: HttpTransport,
    private readonly credentials: Credentials
  ) {}

  async mint(): Promise<GatewayTicket> {
    this.#socketToken = undefined
    const token = await this.credentials.sessionToken()
    if (this.#webapp) {
      const profile = this.config.profile === undefined ? '' : `&profile=${encodeURIComponent(this.config.profile)}`
      try {
        const webappRequest = { method: 'POST', path: `/api/webapp/socket-ticket?socket=gateway${profile}` } as const
        // On an auth-required bind this route also requires a provider session. A refusal
        // of a deployment token must not pass through Credentials' expire-on-401 path.
        return parseTicket(await (token
          ? sendRequest(this.transport, this.config, { ...webappRequest, bearer: token })
          : this.credentials.request(webappRequest)))
      } catch (error) {
        if (hasStatus(error, 404)) this.#webapp = false
        else if (!token || !ticketUnavailable(error)) throw error
      }
    }
    const request = { method: 'POST', path: '/api/auth/ws-ticket' } as const
    try {
      // This endpoint requires a provider session. Its 401 for a deployment session token
      // does not mean the token expired: bypass the ordinary refresh-and-expire path.
      return parseTicket(await (token
        ? sendRequest(this.transport, this.config, { ...request, bearer: token })
        : this.credentials.request(request)))
    } catch (error) {
      if (!token || !ticketUnavailable(error)) throw error
      // A sign-out or account change while minting must not authorize the old token's URL.
      if (await this.credentials.sessionToken() !== token) throw new HermesError({ kind: 'sessionExpired' })
      this.#socketToken = token
      return { kind: 'urlToken' }
    }
  }

  async socketToken(): Promise<Secret | undefined> {
    if (!this.#socketToken) return undefined
    if (await this.credentials.sessionToken() !== this.#socketToken) {
      throw new HermesError({ kind: 'sessionExpired' })
    }
    return this.#socketToken
  }
}

function hasStatus(error: unknown, status: number): boolean {
  return error instanceof HermesError && error.detail.kind === 'unexpected' && error.detail.status === status
}

function ticketUnavailable(error: unknown): boolean {
  return error instanceof HermesError && (error.detail.kind === 'unauthorized' ||
    error.detail.kind === 'sessionExpired' || hasStatus(error, 403) || hasStatus(error, 404))
}

function parseTicket(body: unknown): GatewayTicket {
  if (!isRecord(body) || typeof body.ticket !== 'string' || body.ticket === '' ||
      typeof body.ttl_seconds !== 'number' || !Number.isFinite(body.ttl_seconds) || body.ttl_seconds <= 0 ||
      !Number.isFinite(Date.now() + body.ttl_seconds * 1000)) {
    throw new HermesError({ kind: 'malformed', detail: 'invalid gateway ticket response' })
  }
  return { kind: 'ticket', ticket: body.ticket, expiresAt: Date.now() + body.ttl_seconds * 1000 }
}
