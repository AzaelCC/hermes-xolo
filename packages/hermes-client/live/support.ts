import type { CanonicalEventsResult, CanonicalSnapshot } from '@xolo/hermes-vendored/gateway-contract.generated'
import type { GatewayConnection } from '../src/gateway'
import { Secret } from '../src/secret.ts'

/** Only fixed, locally authored diagnostics may reach the live reporter. */
export class LiveCheckError extends Error {}

export function failureMessage(stage: string, error: unknown): string {
  const detail = error instanceof LiveCheckError ? ` ${error.message}` : ''
  return `Live check failed during ${stage}.${detail} See docs/LIVE_TESTS.md.`
}

export interface LiveSettings {
  url: string
  token: Secret
  graceMs: number
}

export function readSettings(env: Record<string, string | undefined>): LiveSettings {
  if (!env.XOLO_LIVE_URL?.trim() || !env.XOLO_LIVE_TOKEN?.trim()) {
    throw new LiveCheckError('Set XOLO_LIVE_URL and XOLO_LIVE_TOKEN to run pnpm test:live. See docs/LIVE_TESTS.md.')
  }
  let url: URL
  try { url = new URL(env.XOLO_LIVE_URL) } catch { throw new LiveCheckError('XOLO_LIVE_URL must be an HTTP(S) host URL.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new LiveCheckError('XOLO_LIVE_URL must be an HTTP(S) host URL without credentials, query or fragment.')
  }
  const graceMs = Number(env.XOLO_LIVE_ORPHAN_GRACE_MS ?? 300_000)
  if (!Number.isFinite(graceMs) || graceMs <= 0 || graceMs > 300_000) {
    throw new LiveCheckError('XOLO_LIVE_ORPHAN_GRACE_MS must be greater than 0 and at most 300000.')
  }
  return { url: url.href, token: new Secret(env.XOLO_LIVE_TOKEN), graceMs }
}

/** Fixed messages only: assertion diffs and upstream errors can contain credentials. */
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new LiveCheckError(message)
}

/** Subscribe before the action: a fast host may answer in the same turn. */
export class Journal<T> {
  readonly entries: T[] = []
  readonly #listeners = new Set<() => void>()

  push(entry: T): void {
    this.entries.push(entry)
    for (const listener of [...this.#listeners]) listener()
  }

  waitFor(predicate: (entry: T) => boolean, after = 0, timeoutMs = 30_000): Promise<T> {
    return new Promise((resolve, reject) => {
      const inspect = () => {
        const found = this.entries.slice(after).find(predicate)
        if (found === undefined) return
        clearTimeout(timer)
        this.#listeners.delete(inspect)
        resolve(found)
      }
      const timer = setTimeout(() => {
        this.#listeners.delete(inspect)
        reject(new LiveCheckError('The live host did not produce the expected observation before the deadline.'))
      }, timeoutMs)
      this.#listeners.add(inspect)
      inspect()
    })
  }
}

/**
 * What one frame the client sent asked for: its method and, for `client.hello`, the sessions it
 * holds replay watermarks for. Nothing else of the frame is kept, since params can carry secrets.
 */
export interface SentCall {
  method: string
  watermarks?: string[]
}

export function sentCall(data: unknown): SentCall | undefined {
  if (typeof data !== 'string') return undefined
  let frame: unknown
  try { frame = JSON.parse(data) } catch { return undefined }
  if (typeof frame !== 'object' || frame === null) return undefined
  const { method, params } = frame as { method?: unknown; params?: { watermarks?: unknown } }
  if (typeof method !== 'string') return undefined
  const watermarks = params?.watermarks
  return method === 'client.hello' && typeof watermarks === 'object' && watermarks !== null
    ? { method, watermarks: Object.keys(watermarks) }
    : { method }
}

/** Records every call `socket` sends, in order, into `calls`. */
export function recordCalls(socket: WebSocket, calls: SentCall[]): void {
  const send = socket.send.bind(socket)
  socket.send = data => {
    const call = sentCall(data)
    if (call) calls.push(call)
    send(data)
  }
}

/**
 * Poll `session.events.since` until the host has released the session's replay ring, or `deadline`
 * (epoch milliseconds) passes.
 *
 * A released ring answers `latest_seq: 0` under a new `replay_epoch`: the release purges the ring
 * and its counters. A ring that a long reply overflowed also answers `truncated` with no events,
 * but keeps its watermark, so only the former proves the reap. This read attaches no viewer, so it
 * cannot cancel the host's pending orphan close the way `session.resume` would.
 */
export async function waitForFreedRing(
  connection: Pick<GatewayConnection, 'request'>,
  sessionId: string,
  replayEpoch: string,
  lastSeen: number,
  deadline: number
): Promise<void> {
  for (;;) {
    const replay = await connection.request<CanonicalEventsResult>('session.events.since', {
      session_id: sessionId, last_seen: lastSeen, replay_epoch: replayEpoch
    })
    if (replay.latest_seq === 0 && replay.replay_epoch !== replayEpoch) return
    if (Date.now() >= deadline) {
      throw new LiveCheckError('The host did not free the orphan’s replay ring before the deadline; check the configured grace.')
    }
    await new Promise<void>(resolve => setTimeout(resolve, 250))
  }
}

/**
 * `session.resume` until its turn has settled or `deadline` (epoch milliseconds) passes. Returns
 * the last snapshot either way, so the caller checks `running`.
 */
export async function resumeSettled(
  connection: Pick<GatewayConnection, 'request'>,
  storedId: string,
  deadline: number
): Promise<CanonicalSnapshot> {
  for (;;) {
    const snapshot = await connection.request<CanonicalSnapshot>('session.resume', { session_id: storedId })
    if (snapshot.running !== true || Date.now() >= deadline) return snapshot
    await new Promise<void>(resolve => setTimeout(resolve, 250))
  }
}

/** Delete only this run's canonical sessions, using the owner's current revision. */
export async function cleanupSessions(
  connection: Pick<GatewayConnection, 'request'>,
  storedIds: ReadonlySet<string>
): Promise<void> {
  const reasons = new Set<string>()
  for (const id of storedIds) {
    let step = 'resuming it'
    try {
      let snapshot = await connection.request<CanonicalSnapshot>('session.resume', { session_id: id })
      let refused = false
      if (snapshot.running) {
        // The host refuses an interrupt that does not name the turn it stops. A refusal is not
        // final: the turn may have ended on its own, which the wait below finds out.
        await connection.request('session.interrupt', {
          session_id: snapshot.session_id, execution_generation: snapshot.execution_generation
        }).catch(() => { refused = true })
        // The remote host must settle its turn before a destructive mutation is admitted.
        step = 'waiting for its turn to stop'
        snapshot = await resumeSettled(connection, id, Date.now() + 30_000)
      }
      if (snapshot.running) {
        reasons.add(refused
          ? 'interrupting its turn failed and it was still running 30 s later'
          : 'its turn was still running 30 s after the interrupt')
        continue
      }
      step = 'deleting it'
      await connection.request('session.mutate', {
        session_id: id, request_id: crypto.randomUUID(), expected_revision: snapshot.revision,
        expected_generation: snapshot.execution_generation, operation: 'delete', payload: {}
      })
    } catch { reasons.add(`${step} failed`) }
  }
  if (reasons.size > 0) {
    throw new LiveCheckError(`Could not remove a session: ${[...reasons].join('; ')}. ` +
      'Check this run’s xolo-live sessions on the host.')
  }
}
