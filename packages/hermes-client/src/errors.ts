// Design 0001 §3.5: every failure is a HermesError, thrown.

/** Plain JSON, so it crosses the desktop IPC boundary (§7) as is. Never holds a secret (§8). */
export type HermesErrorDetail =
  | { kind: 'unreachable'; cause: string } // DNS, connect, timeout, offline
  | { kind: 'tls'; cause: string }
  | { kind: 'cleartextRefused' }
  | { kind: 'signInAborted' }
  | { kind: 'signInFailed' } // browser sign-in failed; no callback or exchange details
  | { kind: 'unauthorized' } // 401 other than session_expired
  | { kind: 'sessionExpired' } // must sign in again (§4)
  | { kind: 'rateLimited'; retryAfterMs?: number } // 429
  | { kind: 'server'; status: number; code?: string } // 5xx
  | { kind: 'unexpected'; status: number; code?: string } // other 4xx, and anything else that is not 2xx
  | { kind: 'malformed'; detail: string } // body did not parse or lacked a field
  | { kind: 'notConnected' } // gateway call while not open (§6)
  | { kind: 'rpc'; code: number; message: string } // the gateway answered a call with an error
  | { kind: 'timeout' } // a gateway call got no answer in time
  | { kind: 'invalidPath' } // §3.3

export class HermesError extends Error {
  override readonly name = 'HermesError'

  constructor(readonly detail: HermesErrorDetail) {
    super(describe(detail))
  }
}

/** The message for a detail. Built only from the detail, which holds no secret. */
export function describe(detail: HermesErrorDetail): string {
  switch (detail.kind) {
    case 'unreachable':
      return `The host could not be reached: ${detail.cause}`
    case 'tls':
      return `The host's secure connection failed: ${detail.cause}`
    case 'cleartextRefused':
      return 'Plain HTTP is not allowed for this host'
    case 'signInAborted':
      return 'Sign-in cancelled'
    case 'signInFailed':
      return 'Sign-in failed; try again'
    case 'unauthorized':
      return 'The host refused the credentials'
    case 'sessionExpired':
      return 'The sign-in expired; sign in again'
    case 'rateLimited':
      return detail.retryAfterMs === undefined
        ? 'The host is rate limiting requests'
        : `The host is rate limiting requests; retry in ${Math.ceil(detail.retryAfterMs / 1000)} s`
    case 'server':
      return `The host failed with HTTP ${detail.status}`
    case 'unexpected':
      return `The host answered with HTTP ${detail.status}`
    case 'malformed':
      return `The host's answer could not be read: ${detail.detail}`
    case 'notConnected':
      return 'Not connected to the host'
    case 'rpc':
      return `The host returned error ${detail.code}: ${detail.message}`
    case 'timeout':
      return 'The host did not answer in time'
    case 'invalidPath':
      return 'The request path is not allowed'
  }
}
