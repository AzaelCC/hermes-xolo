// Design 0001 §4.4. Wire shapes follow hermes_cli/dashboard_auth/routes.py at the pin.
import type { AuthSession, Identity } from './auth-types'
import { HermesError } from './errors'
import { Secret } from './secret'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const text = (value: unknown): value is string => typeof value === 'string' && value !== ''
const expiry = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const malformed = () => new HermesError({ kind: 'malformed', detail: 'invalid sign-in response' })

export function parseIdentity(body: unknown): Identity {
  if (!isRecord(body) || !text(body.user_id) || !text(body.provider)) throw malformed()
  return {
    userId: body.user_id,
    provider: body.provider,
    ...(text(body.display_name) && { displayName: body.display_name })
  }
}

export function parseTokenResponse(body: unknown): AuthSession {
  if (!isRecord(body) || !text(body.access_token) || typeof body.refresh_token !== 'string' ||
      body.token_type !== 'Bearer' || !expiry(body.expires_at) ||
      !Number.isFinite(body.expires_at * 1000) || !text(body.provider) || !text(body.user_id)) throw malformed()
  return {
    method: 'browser',
    accessToken: new Secret(body.access_token),
    ...(body.refresh_token !== '' && { refreshToken: new Secret(body.refresh_token) }),
    // Hermes Agent uses epoch seconds. Zero means a non-expiring token.
    ...(body.expires_at > 0 && { expiresAt: body.expires_at * 1000 }),
    provider: body.provider,
    userId: body.user_id
  }
}

/** Explicitly reveals secrets only for the protected store write. */
export function serializeSession(session: AuthSession): string {
  return JSON.stringify({
    method: session.method,
    accessToken: session.accessToken.reveal(),
    ...(session.refreshToken && { refreshToken: session.refreshToken.reveal() }),
    ...(session.expiresAt !== undefined && { expiresAt: session.expiresAt }),
    ...(session.provider !== undefined && { provider: session.provider }),
    ...(session.userId !== undefined && { userId: session.userId })
  })
}

/** A broken protected value is absent; the owner deletes it before reporting signedOut. */
export function parseStoredSession(raw: string): AuthSession | undefined {
  let body: unknown
  try { body = JSON.parse(raw) } catch { return undefined }
  if (!isRecord(body) || (body.method !== 'browser' && body.method !== 'sessionToken') || !text(body.accessToken) ||
      (body.refreshToken !== undefined && !text(body.refreshToken)) ||
      (body.expiresAt !== undefined && !expiry(body.expiresAt)) ||
      (body.provider !== undefined && !text(body.provider)) ||
      (body.userId !== undefined && !text(body.userId))) return undefined
  return {
    method: body.method,
    accessToken: new Secret(body.accessToken),
    ...(text(body.refreshToken) && { refreshToken: new Secret(body.refreshToken) }),
    ...(expiry(body.expiresAt) && { expiresAt: body.expiresAt }),
    ...(text(body.provider) && { provider: body.provider }),
    ...(text(body.userId) && { userId: body.userId })
  }
}
