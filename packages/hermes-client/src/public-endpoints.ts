// Design 0001 §3.4: the two endpoints a host answers before sign-in. Bodies are read defensively:
// unknown fields are ignored, a missing or mistyped field the caller needs is `malformed`, and an
// optional field of the wrong type is left out.
//
// Shapes from Hermes Agent at the pin: `get_status` in hermes_cli/web_routers/status.py,
// `api_auth_providers` in hermes_cli/dashboard_auth/routes.py.

import { HermesError } from './errors'

/** What `GET /api/status` tells us: reachability and version. Plain JSON. */
export interface HostStatus {
  version: string
  gatewayRunning?: boolean
  gatewayState?: string
  /** The host's sign-in gate is on. */
  authRequired?: boolean
  /** Sign-in flows the host offers, e.g. `native_pkce` for browser sign-in (§4.2). */
  authFlows?: string[]
}

/** One entry of `GET /api/auth/providers`. Plain JSON. */
export interface Provider {
  name: string
  displayName: string
  supportsPassword: boolean
}

const malformed = (detail: string) => new HermesError({ kind: 'malformed', detail })

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseStatus(body: unknown): HostStatus {
  if (!isRecord(body)) throw malformed('status is not an object')
  const { version } = body
  if (typeof version !== 'string' || version === '') throw malformed('status has no version')
  const status: HostStatus = { version }
  if (typeof body.gateway_running === 'boolean') status.gatewayRunning = body.gateway_running
  if (typeof body.gateway_state === 'string') status.gatewayState = body.gateway_state
  if (typeof body.auth_required === 'boolean') status.authRequired = body.auth_required
  if (Array.isArray(body.auth_flows)) {
    status.authFlows = body.auth_flows.filter((flow): flow is string => typeof flow === 'string')
  }
  return status
}

/** An empty list is valid: a session-token-only or loopback deployment offers no browser sign-in. */
export function parseProviders(body: unknown): Provider[] {
  if (!isRecord(body) || !Array.isArray(body.providers)) throw malformed('providers is not a list')
  return body.providers.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name === '') {
      throw malformed('a provider has no name')
    }
    return {
      name: entry.name,
      displayName: typeof entry.display_name === 'string' && entry.display_name !== '' ? entry.display_name : entry.name,
      supportsPassword: entry.supports_password === true
    }
  })
}
