// What the stores use of a host's GatewayConnection (design 0001 §6.1), so tests can pass a fake.
import { HermesError, type GatewayConnection } from '@xolo/hermes-client/gateway'
import type { HostApi } from '@xolo/hermes-client/host'

export type Gateway = Pick<
  GatewayConnection,
  | 'state'
  | 'request'
  | 'onEvent'
  | 'onRequest'
  | 'onState'
  | 'onResync'
  | 'setShownSessions'
  | 'setWorkingSessions'
  | 'start'
  | 'stop'
  | 'wake'
>

/** Builds a new, idle connection for a host. `stop()` is final, so a stopped one is replaced. */
export type GatewayFactory = (host: HostApi) => Gateway

/** A call that failed because no socket was open: the store loads again once one opens. */
export function isNotConnected(error: unknown): boolean {
  return error instanceof HermesError && error.detail.kind === 'notConnected'
}
