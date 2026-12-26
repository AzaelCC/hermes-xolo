// @xolo/hermes-client/host: the trusted runtime's entry point (design 0001 §2). On mobile it runs in
// the app's JavaScript runtime; on desktop only in Electron main.

export type {
  BrowserLauncher,
  HttpRequest,
  HttpResponse,
  HttpTransport,
  LoopbackReceiver,
  Random,
  SecretStore,
  SocketOpener
} from './adapters'
export type { AuthSession, AuthState, Identity } from './auth-types'
export { SIGN_IN_TIMEOUT_MS } from './browser-sign-in'
export { Credentials, REFRESH_EARLY_MS } from './credentials'
export { isLocalHostName, isTransportAllowed } from './cleartext'
export type { CustomHeader, HostConfig, HostId } from './config'
export { HermesError, type HermesErrorDetail } from './errors'
export type { GatewayTicket, HostApi, SocketPrep } from './host-api'
export type { StoredTranscriptRow } from '@xolo/hermes-vendored/gateway-contract.generated'
export {
  HOST_FILE_CACHE_BYTES, createHostFiles, isHostFileReason, resolveHostPath,
  type HostFileData, type HostFileReason, type HostFiles, type HostFilesOptions, type HostFileResult
} from './host-files'
export { HostSession, type HostSessionAdapters } from './host-session'
export type { HostStatus, Provider } from './public-endpoints'
export { CONNECT_TIMEOUT_MS, MANAGED_HEADERS, RESPONSE_TIMEOUT_MS, checkPath, hostUrl, refusalCode } from './request'
export { Secret } from './secret'
