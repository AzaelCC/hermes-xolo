import type { CanonicalSnapshot } from '@xolo/hermes-vendored/gateway-contract.generated'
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

/** Delete only this run's canonical sessions, using the owner's current revision. */
export async function cleanupSessions(
  connection: Pick<GatewayConnection, 'request'>,
  storedIds: ReadonlySet<string>
): Promise<void> {
  let failed = false
  for (const id of storedIds) {
    try {
      let snapshot = await connection.request<CanonicalSnapshot>('session.resume', { session_id: id })
      if (snapshot.running) {
        await connection.request('session.interrupt', { session_id: snapshot.session_id })
        const deadline = Date.now() + 30_000
        while (snapshot.running && Date.now() < deadline) {
          // The remote host must settle its turn before a destructive mutation is admitted.
          await new Promise<void>(resolve => setTimeout(resolve, 250))
          snapshot = await connection.request<CanonicalSnapshot>('session.resume', { session_id: id })
        }
      }
      if (snapshot.running) { failed = true; continue }
      await connection.request('session.mutate', {
        session_id: id, request_id: crypto.randomUUID(), expected_revision: snapshot.revision,
        expected_generation: snapshot.execution_generation, operation: 'delete', payload: {}
      })
    } catch { failed = true }
  }
  if (failed) throw new LiveCheckError('Live session cleanup failed; check this run’s sessions on the host.')
}
