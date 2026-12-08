// Design 0001 §4: secrets stay in the trusted runtime; observers receive only Identity.
import type { Secret } from './secret'

export interface Identity {
  userId: string
  displayName?: string
  provider: string
}

export interface AuthSession {
  method: 'browser' | 'sessionToken'
  accessToken: Secret
  refreshToken?: Secret
  /** Epoch milliseconds; absent means the token does not expire. */
  expiresAt?: number
  provider?: string
  userId?: string
}

export type AuthState =
  | { kind: 'signedOut' }
  | { kind: 'signedIn'; identity: Identity }
  | { kind: 'expired' }
