// Design 0001 §6.2: why one dial of the gateway socket ended. Close codes are Hermes Agent's, at the
// pinned commit: hermes_cli/web_routers/chat_ws.py (`_close_unless_sidecar_allowed`, `gateway_ws`),
// gateway/run_api.py, and hermes_cli/web_server_session_relay.py (`SessionRelay`, 4513 / 4514).
import { WS_CLOSE_GATEWAY_LOST, WS_CLOSE_GATEWAY_UNAVAILABLE } from '@xolo/hermes-vendored/json-rpc-gateway'
import { HermesError } from './errors'

export type DialEnd =
  | { kind: 'ticketRefused' } // mint 401/403
  | { kind: 'upgradeRefused' } // handshake 401/403, or close 4401 / 4403 / 4408
  | { kind: 'unavailable' } // close 4404 (gateway disabled)
  | { kind: 'tryLater' } // close 1013, 1012, 1001, 4513, 4514, or mint 5xx
  | { kind: 'heartbeatLost' } // the vendored client's heartbeat deadline passed, or its stall probe failed
  | { kind: 'networkLost'; cause: string } // `cause` is ours, never the platform's text (§8)

/** A socket that closed with `code`, before or after it opened. */
export function closeEnd(code: number): DialEnd {
  switch (code) {
    case 4401:
    case 4403:
    case 4408:
      return { kind: 'upgradeRefused' }
    case 4404:
      return { kind: 'unavailable' }
    // 4513 and 4514: the relay in front of the gateway could not reach it, or lost it. The host is
    // there, its gateway is not, yet; Hermes Agent's own clients retry these as transient.
    case 1001:
    case 1012:
    case 1013:
    case WS_CLOSE_GATEWAY_UNAVAILABLE:
    case WS_CLOSE_GATEWAY_LOST:
      return { kind: 'tryLater' }
    default:
      return { kind: 'networkLost', cause: `closed with code ${code}` }
  }
}

/**
 * Hermes Agent sends its refusals before accepting the upgrade, and an ASGI server answers a close
 * before accept with an HTTP 403, so the close code rarely reaches the client. Only the platform's
 * error text tells a refusal from a network failure: React Native's names the status on Android
 * ("Expected HTTP 101 response but was '403 Forbidden'") and iOS. Chromium gives no detail, so
 * there a refusal is `networkLost`.
 */
export function isRefusedHandshake(text: string | undefined): boolean {
  return text !== undefined && /\b40[13]\b/.test(text)
}

/** What a failed `HostApi` call before the socket (auth check, mint, socket preparation) means. */
export type HostFailure = { kind: 'signInRequired' } | DialEnd

export function hostFailure(error: unknown): HostFailure {
  if (!(error instanceof HermesError)) return { kind: 'networkLost', cause: 'the host API call failed' }
  const detail = error.detail
  switch (detail.kind) {
    case 'sessionExpired':
    case 'signInFailed':
      return { kind: 'signInRequired' }
    case 'unauthorized':
      return { kind: 'ticketRefused' }
    case 'unexpected':
      return detail.status === 401 || detail.status === 403 ? { kind: 'ticketRefused' } : { kind: 'tryLater' }
    case 'unreachable':
    case 'tls':
      return { kind: 'networkLost', cause: detail.cause }
    case 'cleartextRefused':
      // Only editing the host changes this, and that makes a new connection: retry slowly.
      return { kind: 'unavailable' }
    default:
      // server, rateLimited, malformed and the gateway-call kinds the host never throws.
      return { kind: 'tryLater' }
  }
}
