// Design 0005 §9 and R61: the session screen's connection bar, mapped from the connection state.
//
// The bar is one selector: the session screen draws it and gives its text as the reason for every
// action that needs the host while it shows. `connecting` waits a second before it shows, so a
// quick reconnect never flashes it, and a `waiting` countdown comes from the retry deadline the
// connections store recorded.
import type { ConnectionState } from '@xolo/hermes-client/gateway'

export type ConnectionBarKind = 'connecting' | 'reconnecting' | 'offline' | 'signInRequired'

export type ConnectionBarTone = 'info' | 'warning' | 'danger'

export type ConnectionBarAction = 'retry' | 'signIn'

export interface ConnectionBarView {
  kind: ConnectionBarKind
  tone: ConnectionBarTone
  /** The visible row, countdown included. */
  text: string
  /**
   * What the live region says. It stays the same while a countdown ticks, so a screen reader
   * hears the row change rather than every second.
   */
  announcement: string
  action?: ConnectionBarAction
}

export interface ConnectionBarInput {
  hostName: string
  connection: ConnectionState | undefined
  /** The deadline the store recorded when the connection began waiting. */
  retryAt: number | undefined
  /** When the store saw this connecting attempt begin. */
  connectingAt: number | undefined
  /** The platform's last report; false means no network. Undefined until it reports. */
  online: boolean | undefined
  /** The session has loaded at least once. */
  loaded: boolean
  now: number
}

/** The delay before a first connection says it is connecting (design 0005 §9). */
export const CONNECTING_DELAY_MS = 1_000

const retrying = (hostName: string, text: string): ConnectionBarView => ({
  kind: 'reconnecting', tone: 'warning', text,
  // The same announcement while waiting and while the next dial runs, so only the row changes.
  announcement: `Can’t reach ${hostName}. Retrying.`, action: 'retry'
})

/** How many seconds `waiting` still has to go, rounded up, never below zero. */
export function retrySeconds(retryAt: number, now: number): number {
  return Math.max(0, Math.ceil((retryAt - now) / 1_000))
}

/**
 * The bar's row, or undefined while it hides. `open`, `idle` and `stopped` hide it, as does a
 * first connection during its first second. A network the platform reports as gone outranks the
 * connection's own state: away from the network, that is the reason for everything that needs the
 * host, and sign-in can wait until it comes back.
 */
export function connectionBar({
  hostName, connection, retryAt, connectingAt, online, loaded, now
}: ConnectionBarInput): ConnectionBarView | undefined {
  if (!connection) return undefined
  if (connection.kind === 'open' || connection.kind === 'idle' || connection.kind === 'stopped') {
    return undefined
  }
  if (online === false) return { kind: 'offline', tone: 'warning', text: 'Offline.', announcement: 'Offline.' }
  if (connection.kind === 'signInRequired') {
    const text = `${hostName} needs you to sign in again.`
    return { kind: 'signInRequired', tone: 'danger', text, announcement: text, action: 'signIn' }
  }
  if (connection.kind === 'waiting') {
    const seconds = retrySeconds(retryAt ?? now + connection.retryInMs, now)
    // A non-breaking space keeps the number and its unit on one line on a narrow bar.
    return retrying(hostName, `Can’t reach ${hostName}. Retrying in ${seconds}\u00A0s.`)
  }
  // A connection after a drop, or a rebuilt one, is reconnecting even before the session loaded.
  if (loaded || connection.attempt > 1) return retrying(hostName, `Can’t reach ${hostName}. Retrying…`)
  if (connectingAt !== undefined && now - connectingAt >= CONNECTING_DELAY_MS) {
    const text = `Connecting to ${hostName}…`
    return { kind: 'connecting', tone: 'info', text, announcement: text }
  }
  return undefined
}

/** Whether the bar's text changes with the clock, so the screen only ticks while it does. */
export function connectionBarUsesClock(connection: ConnectionState | undefined, loaded: boolean): boolean {
  return connection?.kind === 'waiting'
    || (connection?.kind === 'connecting' && connection.attempt === 1 && !loaded)
}
