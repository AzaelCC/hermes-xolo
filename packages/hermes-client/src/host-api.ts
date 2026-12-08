// Design 0001 §5.1: the JSON surface shared by the trusted runtime and its UI proxy.
import type { AuthState, Identity } from './auth-types'
import type { HostStatus, Provider } from './public-endpoints'
import type { HttpMethod } from './request'

export interface HostApi {
  status(): Promise<HostStatus>
  providers(): Promise<Provider[]>
  authState(): Promise<AuthState>
  signInWithBrowser(provider?: string): Promise<Identity>
  signInWithToken(token: string): Promise<Identity>
  cancelSignIn(): Promise<void>
  signOut(): Promise<void>
  mintTicket(): Promise<GatewayTicket>
  request(method: HttpMethod, path: string, body?: unknown): Promise<unknown>
  socketPrep(): Promise<SocketPrep>
}

export type GatewayTicket =
  | { kind: 'ticket'; ticket: string; expiresAt: number }
  | { kind: 'urlToken' }

export interface SocketPrep {
  /** Never log this URL: the session-token fallback carries a long-lived credential. */
  url: string
  /** Desktop IPC registers these in main instead of returning them (§7.3). */
  headers: Record<string, string>
}
