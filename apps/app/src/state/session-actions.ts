// Design 0004 §3 and §7: rename, archive/unarchive and delete through the host's edit fence.
// Each action reads the mutation snapshot, sends a fresh request_id with the expected revision
// (and generation for delete), retries once on a conflict, and applies the host's answer to the
// session list. Refusals are fixed text naming only the host's display name.
import type { AppApi, HostSummary, SessionRow } from '@xolo/data'
import { HermesError } from '@xolo/hermes-client/host'
import { isRecord } from '../transcript/guards'
import type { ConnectionsStore } from './connections'
import type { SessionListStore } from './session-list'
import { titleFromPreview, UNTITLED } from './session-row'

export interface SessionActions {
  rename(sessionId: string, title: string): Promise<ActionOutcome>
  setArchived(sessionId: string, archived: boolean): Promise<ActionOutcome>
  delete(sessionId: string): Promise<ActionOutcome>
}

export type ActionOutcome =
  | { ok: true; row?: SessionRow } // rename and archive: the row as the host now has it
  | { ok: false; reason: ActionRefusal; message: string }

export type ActionRefusal = 'busy' | 'notFound' | 'denied' | 'unavailable' | 'invalid' | 'offline' | 'failed'

export interface SessionActionsOptions {
  randomId(): string
  now?: () => number
}

type Verb = 'rename' | 'archive' | 'delete'
type Host = Pick<HostSummary, 'id' | 'displayName' | 'profile'>

interface Snapshot {
  revision: number
  generation: number
}

interface MutationCall {
  method: 'PATCH' | 'DELETE'
  path: string
  body?: unknown
}

const isIndex = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const sessionPath = (sessionId: string): string => `/api/sessions/${encodeURIComponent(sessionId)}`

export function createSessionActions(
  api: AppApi,
  connections: ConnectionsStore,
  list: SessionListStore,
  host: Host,
  options: SessionActionsOptions
): SessionActions {
  const now = options.now ?? Date.now

  function refusal(reason: ActionRefusal, message: string): ActionOutcome {
    return { ok: false, reason, message }
  }

  /** Design 0005 §9.5: the connection bar's text is the reason while the connection is not open. */
  function offline(): ActionOutcome {
    const state = list.getState()
    const loaded = state.hostId === host.id && state.source === 'host'
    const bar = connections.bar(host.id, host.displayName, loaded, now())
    return refusal('offline', bar?.text ?? 'Offline.')
  }

  function failed(verb: Verb): ActionOutcome {
    return refusal('failed', `Couldn't ${verb} it. Try again.`)
  }

  function busy(verb: Verb): ActionOutcome {
    return refusal('busy', `${host.displayName} didn't ${verb} it: the session is running. Stop it, then try again.`)
  }

  function isConnected(): boolean {
    return connections.getState().byHost.get(host.id)?.kind === 'open'
  }

  function isConflict(error: unknown): boolean {
    return error instanceof HermesError && error.detail.kind === 'unexpected' &&
      error.detail.status === 409 &&
      (error.detail.code === 'revision_conflict' || error.detail.code === 'stale_generation')
  }

  function failureOutcome(error: unknown, verb: Verb, sessionId: string): ActionOutcome {
    if (error instanceof HermesError) {
      const detail = error.detail
      if (detail.kind === 'notConnected' || detail.kind === 'unreachable' || detail.kind === 'tls') {
        return offline()
      }
      if (detail.kind === 'unexpected') {
        if (detail.status === 404) {
          list.removeRow(host.id, sessionId)
          return refusal('notFound', `This session is no longer on ${host.displayName}.`)
        }
        if (detail.status === 403) {
          return refusal('denied', `${host.displayName} doesn't let you change this session.`)
        }
        if (detail.status === 400 || detail.status === 422) {
          return refusal('invalid', `${host.displayName} didn't accept that title.`)
        }
        if (detail.status === 409 && (detail.code === 'session_busy' || detail.code === 'unknown_execution')) {
          return busy(verb)
        }
      }
      if (detail.kind === 'server' && detail.status === 503 &&
          (detail.code === 'runtime_draining' || detail.code === 'storage_unavailable')) {
        return refusal('unavailable', `${host.displayName} is busy. Try again in a moment.`)
      }
    }
    return failed(verb)
  }

  type RowAnswer =
    | { kind: 'row'; row: SessionRow }
    | { kind: 'missing' }
    | { kind: 'invalid' }

  function rewrittenRow(previous: SessionRow | undefined, answer: unknown): RowAnswer {
    if (!isRecord(answer) || !('title' in answer)) return { kind: 'invalid' }
    const raw = answer.title
    if (raw !== null && typeof raw !== 'string') return { kind: 'invalid' }
    if (!previous) return { kind: 'missing' }
    const hasTitle = typeof raw === 'string' && raw.trim() !== ''
    const title = hasTitle ? raw : ((previous.preview && titleFromPreview(previous.preview)) || UNTITLED)
    return { kind: 'row', row: { ...previous, title, untitled: !hasTitle } }
  }

  function archivedRow(previous: SessionRow | undefined, answer: unknown): RowAnswer {
    if (!isRecord(answer) || typeof answer.archived !== 'boolean') return { kind: 'invalid' }
    if (!previous) return { kind: 'missing' }
    return { kind: 'row', row: { ...previous, archived: answer.archived } }
  }

  async function readSnapshot(sessionId: string): Promise<Snapshot | 'missing' | 'invalid'> {
    const query = host.profile === undefined
      ? ''
      : `?profile=${encodeURIComponent(host.profile)}`
    const answer = await api.host(host.id).request(
      'GET', `${sessionPath(sessionId)}/mutation-snapshot${query}`
    )
    if (!isRecord(answer)) return 'invalid'
    if (answer.exists === false) return 'missing'
    if (answer.exists !== true || !isIndex(answer.runtime_revision) || !isIndex(answer.runtime_generation)) {
      return 'invalid'
    }
    return { revision: answer.runtime_revision, generation: answer.runtime_generation }
  }

  function renameCall(
    sessionId: string,
    snapshot: Snapshot,
    requestId: string,
    title: string
  ): MutationCall {
    return {
      method: 'PATCH',
      path: sessionPath(sessionId),
      body: {
        title,
        request_id: requestId,
        expected_revision: snapshot.revision,
        ...(host.profile === undefined ? {} : { profile: host.profile })
      }
    }
  }

  function archiveCall(
    sessionId: string,
    snapshot: Snapshot,
    requestId: string,
    archived: boolean
  ): MutationCall {
    return {
      method: 'PATCH',
      path: sessionPath(sessionId),
      body: {
        archived,
        request_id: requestId,
        expected_revision: snapshot.revision,
        ...(host.profile === undefined ? {} : { profile: host.profile })
      }
    }
  }

  function deleteCall(sessionId: string, snapshot: Snapshot, requestId: string): MutationCall {
    const params = new URLSearchParams()
    params.set('request_id', requestId)
    params.set('expected_revision', String(snapshot.revision))
    params.set('expected_generation', String(snapshot.generation))
    if (host.profile !== undefined) params.set('profile', host.profile)
    return { method: 'DELETE', path: `${sessionPath(sessionId)}?${params.toString()}` }
  }

  async function execute(
    verb: Verb,
    sessionId: string,
    call: (snapshot: Snapshot, requestId: string) => MutationCall
  ): Promise<ActionOutcome> {
    if (!isConnected()) return offline()
    let retried = false
    for (;;) {
      let snapshot: Snapshot | 'missing' | 'invalid'
      try {
        snapshot = await readSnapshot(sessionId)
      } catch (error) {
        return failureOutcome(error, verb, sessionId)
      }
      if (snapshot === 'missing') {
        list.removeRow(host.id, sessionId)
        return refusal('notFound', `This session is no longer on ${host.displayName}.`)
      }
      if (snapshot === 'invalid') return failed(verb)
      let answer: unknown
      try {
        const requestId = options.randomId()
        const request = call(snapshot, requestId)
        answer = await api.host(host.id).request(request.method, request.path, request.body)
      } catch (error) {
        if (!retried && isConflict(error)) {
          retried = true
          continue
        }
        return failureOutcome(error, verb, sessionId)
      }
      if (verb === 'delete') {
        list.removeRow(host.id, sessionId)
        return { ok: true }
      }
      const state = list.getState()
      const previous = state.hostId === host.id
        ? [...(state.rows ?? []), ...(state.archived.rows ?? [])].find(row => row.sessionId === sessionId)
        : undefined
      const answerRow = verb === 'rename'
        ? rewrittenRow(previous, answer)
        : archivedRow(previous, answer)
      if (answerRow.kind === 'invalid') return failed(verb)
      if (answerRow.kind === 'missing') {
        // No row to update (for example an archived or searched session): ask the host for its
        // real row instead of inventing one from the answer's title or archived flag.
        if (list.getState().hostId === host.id) void list.refresh()
        return { ok: true }
      }
      list.applyRow(host.id, answerRow.row)
      return { ok: true, row: answerRow.row }
    }
  }

  return {
    rename: (sessionId, title) =>
      execute('rename', sessionId, (snapshot, requestId) =>
        renameCall(sessionId, snapshot, requestId, title)),
    setArchived: (sessionId, archived) =>
      execute('archive', sessionId, (snapshot, requestId) =>
        archiveCall(sessionId, snapshot, requestId, archived)),
    delete: sessionId =>
      execute('delete', sessionId, (snapshot, requestId) =>
        deleteCall(sessionId, snapshot, requestId))
  }
}
