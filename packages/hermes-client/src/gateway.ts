// @xolo/hermes-client/gateway: the UI runtime's entry point (design 0001 §2, §6). It reaches the
// trusted runtime only through a HostApi: the HostSession itself on mobile, the IPC proxy on desktop.

export type { TranscriptMessage } from '@xolo/hermes-vendored/gateway-contract.generated'
export type { ServerRequest, ServerRequestHandler } from '@xolo/hermes-vendored/json-rpc-channel'
export type { GatewayEvent, GatewayEventName } from '@xolo/hermes-vendored/json-rpc-gateway'
export { APPROVAL_RESPOND_TIMEOUT_MS } from '@xolo/hermes-vendored/json-rpc-gateway'
export type { SocketOpener } from './adapters'
export type { AuthState, Identity } from './auth-types'
export type { DialEnd } from './dial-end'
export { HermesError, type HermesErrorDetail } from './errors'
export {
  CONNECT_TIMEOUT_MS,
  type ConnectionState,
  GATEWAY_SUBPROTOCOL,
  GatewayConnection,
  type GatewayConnectionOptions,
  REQUEST_TIMEOUT_MS,
  RETRY_BASE_MS,
  RETRY_CAP_MS,
  STABLE_OPEN_MS,
  TICKET_SUBPROTOCOL_PREFIX,
  WAKE_PROBE_TIMEOUT_MS
} from './gateway-connection'
export type { GatewayTicket, HostApi, SocketPrep } from './host-api'
export type { HostStatus, Provider } from './public-endpoints'
