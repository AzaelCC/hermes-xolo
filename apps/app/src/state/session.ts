// Design 0002 §7.3 and §7.6 (Session), design 0001 §6.4, design 0005 §4.4: the open session's
// transcript on the item model.
//
// The store draws what the host sends. It loads the session with `session.resume` (by its stored
// id) once the connection is open, and again on `onResync`, on `session.replay_gap` and after the
// connection was rebuilt; each time it adopts the runtime id the answer returns, tells the
// connection which session is shown, and repaints the transcript model from the answer. Only the
// events of the open session are applied (§4.2), built by `applyEvent`; the events the vendored
// client replays after a reconnect arrive around the call and are applied once, by `replayAfter`
// (§4.4, R62).
import { HermesError, type GatewayEvent } from '@xolo/hermes-client/gateway'
import type { HostId } from '@xolo/hermes-client/host'
import {
  answeredRewrite,
  beginRewrite,
  failedRewrite,
  truncateParams,
  turnsAfter,
  type ActionResult
} from '../transcript/actions'
import { readSessionAnswer } from '../transcript/answer'
import { addNotice, applyEvent, dropNotice } from '../transcript/events'
import type { ItemId, TranscriptState, UserItem } from '../transcript/model'
import { repaint, replayAfter } from '../transcript/repaint'
import type { ConnectionsStore } from './connections'
import { isNotConnected, type Gateway } from './gateway'
import { DECLINED_NOTICE, readPrompt, type DeclinedPrompt } from './prompts'
import { createStore } from './store'

export interface SessionState {
  hostId?: HostId
  /** The stored session id, which stays the same across resumes. */
  sessionId?: string
  title?: string
  status: 'idle' | 'loading' | 'ready' | 'failed'
  /** The transcript model: the items and what live events need to place more (design 0005 §3, §4). */
  transcript: TranscriptState
  /** A turn is running on the host, as the model says. */
  running: boolean
}

export interface SessionStoreOptions {
  randomId: () => string
  /** The clock the item model stamps times with; tests inject one (design 0005 §4.2). */
  now?: () => number
}

interface OpenSession {
  hostId: HostId
  storedId: string
  runtimeId?: string
  gateway: Gateway
  detach: () => void
  /** Lets go of the host's connection. */
  release: () => void
  /** Load once the connection is open: nothing loaded yet, a load failed offline, or a new connection. */
  needsLoad: boolean
  loading: boolean
  /** Another load was asked for while one ran. */
  again: boolean
  /** Events and declined prompts that arrive while `session.resume` is answering. */
  buffer?: { events: GatewayEvent[]; declined: DeclinedPrompt[] }
  /** How many prompts this screen sent, for `u:local:<n>` (§3.3): an id never changes. */
  localPrompts: number
  closed: boolean
}

export const LOAD_FAILED_NOTICE = 'Xolo could not refresh this session. What is shown may be out of date.'
export const RUNNING_REASON = 'Wait for the reply to finish, or stop it'
export const NOT_CONNECTED_REASON = 'Not connected to the host'
export const STALE_TARGET_MESSAGE = 'The session changed. Try again.'
/** The host's refusal of an unconfirmed deep truncation (methods_prompt.py). */
const DEEP_TRUNCATE_CODE = 4033
/** A row id the session no longer holds: the session changed elsewhere (methods_prompt.py). */
const STALE_TARGET_CODE = 4018

function rpcCode(error: unknown): number | undefined {
  return error instanceof HermesError && error.detail.kind === 'rpc' ? error.detail.code : undefined
}

function failureMessage(error: unknown): string {
  if (error instanceof HermesError) {
    return error.detail.kind === 'rpc' ? error.detail.message : error.message
  }
  return error instanceof Error ? error.message : String(error)
}

export interface ActionOptions {
  /** The user confirmed replacing the later turns the host's deep-truncation refusal warned about. */
  confirmed?: boolean
}

const IDLE: SessionState = { status: 'idle', transcript: { items: [] }, running: false }

/** A turn still running in the model: the store's `running` is the model's, never a separate flag. */
const isRunning = (transcript: TranscriptState): boolean =>
  transcript.items.some(item => item.kind === 'turn' && item.state === 'running')

export function createSessionStore(
  connections: ConnectionsStore,
  options: SessionStoreOptions
) {
  const { getState, setState, subscribe } = createStore<SessionState>(IDLE)
  const now = options.now ?? (() => Date.now())
  let current: OpenSession | undefined

  function update(open: OpenSession, patch: Partial<SessionState>): void {
    if (current === open) setState({ ...getState(), ...patch })
  }

  /** Tells the connection which runtime id has a running turn, for the stall probe (§4.5). */
  function syncWorking(open: OpenSession): void {
    if (current !== open) return
    const runtimeId = open.runtimeId
    open.gateway.setWorkingSessions(getState().running && runtimeId !== undefined ? [runtimeId] : [])
  }

  function setTranscript(open: OpenSession, transcript: TranscriptState): void {
    if (current !== open || transcript === getState().transcript) return
    const wasRunning = getState().running
    const running = isRunning(transcript)
    update(open, { transcript, running })
    if (running !== wasRunning) syncWorking(open)
  }

  function addLocalNotice(open: OpenSession, text: string): void {
    if (current !== open) return
    setTranscript(open, addNotice(getState().transcript, 'warning', text))
  }

  /** Applies one event of the open session to the model (design 0005 §4.2). */
  function apply(open: OpenSession, event: GatewayEvent): void {
    if (current !== open) return
    if (event.type === 'session.replay_gap') {
      // The vendored replay could not cover the gap: the snapshot is authoritative (§4.4).
      void load(open)
      return
    }
    setTranscript(open, applyEvent(getState().transcript, event, now()))
  }

  function onEvent(open: OpenSession, event: GatewayEvent): void {
    if (open.closed) return
    if (open.buffer) {
      open.buffer.events.push(event)
      return
    }
    if (open.runtimeId !== undefined && event.session_id === open.runtimeId) apply(open, event)
  }

  function onDeclined(open: OpenSession, declined: DeclinedPrompt): void {
    if (open.buffer) open.buffer.declined.push(declined)
    else if (declined.sessionId === open.runtimeId) addLocalNotice(open, DECLINED_NOTICE[declined.kind])
  }

  async function load(open: OpenSession): Promise<void> {
    if (open.closed) return
    if (open.loading) {
      open.again = true
      return
    }
    const gateway = open.gateway
    if (gateway.state.kind !== 'open') {
      open.needsLoad = true
      return
    }
    open.needsLoad = false
    open.loading = true
    const buffer: NonNullable<OpenSession['buffer']> = { events: [], declined: [] }
    open.buffer = buffer
    if (getState().status === 'failed') update(open, { status: 'loading' })
    try {
      const answer = await gateway.request('session.resume', { session_id: open.storedId })
      if (open.closed || open.gateway !== gateway) return
      const session = readSessionAnswer(answer)
      if (!session) throw new Error('session.resume answered without session ids')
      open.runtimeId = session.runtimeId
      gateway.setShownSessions([session.runtimeId])
      // The stored rows are authoritative, and what only live events carried survives (§4.4). A
      // failed refresh's notice is out of date now. The events buffered during the call that the
      // snapshot does not hold are applied after it, in order, once.
      const drawn = dropNotice(getState().transcript, LOAD_FAILED_NOTICE)
      const repainted = repaint(drawn, session.snapshot)
      const events = buffer.events.filter(event => event.session_id === session.runtimeId)
      const replayed = replayAfter(repainted, events, session.snapshot.lastSequence, now())
      update(open, {
        title: session.title,
        status: 'ready',
        transcript: replayed,
        running: isRunning(replayed)
      })
      syncWorking(open)
      open.buffer = undefined
      for (const declined of buffer.declined) onDeclined(open, declined)
      for (const value of session.prompts) {
        const prompt = readPrompt(value)
        if (prompt) connections.decline(open.hostId, session.runtimeId, prompt)
      }
    } catch (error) {
      if (open.closed || open.gateway !== gateway) return
      // Offline: the next open loads it (and a reconnect's resync asks for it too).
      if (isNotConnected(error)) open.needsLoad = true
      else if (getState().status === 'loading') update(open, { status: 'failed' })
      else addLocalNotice(open, LOAD_FAILED_NOTICE)
    } finally {
      if (open.buffer === buffer) open.buffer = undefined
      open.loading = false
      if (open.again && !open.closed) {
        open.again = false
        void load(open)
      }
    }
  }

  function attach(open: OpenSession, gateway: Gateway): void {
    open.gateway = gateway
    const offs = [
      gateway.onEvent(event => onEvent(open, event)),
      gateway.onResync(ids => {
        if (open.runtimeId !== undefined && ids.includes(open.runtimeId)) void load(open)
      }),
      // Reports the current state at once: an open connection loads now.
      gateway.onState(state => {
        if (state.kind === 'open' && open.needsLoad) void load(open)
      })
    ]
    open.detach = () => { for (const off of offs) off() }
  }

  function close(): void {
    const open = current
    if (!open) return
    open.closed = true
    open.detach()
    open.gateway.setShownSessions([])
    open.gateway.setWorkingSessions([])
    open.release()
    current = undefined
    setState(IDLE)
  }

  /**
   * Retries a turn or edits a user message: one `prompt.submit` that truncates at the target
   * (§7.2, §7.3). Refused while a turn runs or the host is not connected; a stale row id resyncs
   * the session; a deep-truncation refusal asks the user to confirm.
   */
  async function rewrite(
    kind: 'retry' | 'edit',
    targetId: ItemId,
    text: string | undefined,
    action: ActionOptions
  ): Promise<ActionResult> {
    const open = current
    if (open === undefined || open.closed) return { ok: false, message: NOT_CONNECTED_REASON }
    const state = getState()
    if (state.running || isRunning(state.transcript)) return { ok: false, message: RUNNING_REASON }
    if (open.gateway.state.kind !== 'open' || open.runtimeId === undefined) {
      return { ok: false, message: NOT_CONNECTED_REASON }
    }
    if (state.transcript.pendingAction !== undefined) return { ok: false, message: RUNNING_REASON }

    let target: UserItem | undefined
    if (kind === 'retry') {
      const at = state.transcript.items.findIndex(
        item => item.kind === 'turn' && item.id === targetId
      )
      if (at >= 0) {
        for (let index = at - 1; index >= 0; index--) {
          const item = state.transcript.items[index]
          if (item?.kind === 'user') {
            target = item
            break
          }
        }
      }
    } else {
      const item = state.transcript.items.find(
        candidate => candidate.kind === 'user' && candidate.id === targetId
      )
      if (item?.kind === 'user') target = item
    }
    if (target === undefined) return { ok: false, message: STALE_TARGET_MESSAGE }
    const nextText = kind === 'edit' ? text ?? target.text : target.text

    const params = truncateParams(state.transcript.items, target, action)
    setTranscript(open, beginRewrite(state.transcript, { kind, targetId: target.id, text: nextText }))
    try {
      const answer = await open.gateway.request('prompt.submit', {
        session_id: open.runtimeId,
        text: nextText,
        ...params
      })
      if (current !== open) return { ok: false, message: NOT_CONNECTED_REASON }
      setTranscript(open, answeredRewrite(getState().transcript, answer))
      return { ok: true }
    } catch (error) {
      if (current !== open) return { ok: false, message: failureMessage(error) }
      const restored = failedRewrite(getState().transcript)
      setTranscript(open, restored)
      if (rpcCode(error) === STALE_TARGET_CODE) {
        void load(open)
        return { ok: false, message: STALE_TARGET_MESSAGE }
      }
      if (rpcCode(error) === DEEP_TRUNCATE_CODE && action.confirmed !== true) {
        const restoredTarget = restored.items.find(
          (item): item is UserItem => item.kind === 'user' && item.id === targetId
        )
        const later = restoredTarget === undefined ? 0 : turnsAfter(restored.items, restoredTarget)
        return { ok: false, confirmTurns: later + 1 }
      }
      return { ok: false, message: failureMessage(error) }
    }
  }

  /** Reloads the session after a failed load. */
  function reload(): void {
    if (current) void load(current)
  }

  /** Retries a reply's turn with a truncating submit in its place (design 0005 §7.2). */
  function retry(turnId: ItemId, action: ActionOptions = {}): Promise<ActionResult> {
    return rewrite('retry', turnId, undefined, action)
  }

  /** Edits a user message with a truncating submit in its place (design 0005 §7.2). */
  function edit(userItemId: ItemId, text: string, action: ActionOptions = {}): Promise<ActionResult> {
    return rewrite('edit', userItemId, text, action)
  }

  return {
    getState,
    subscribe,
    reload,
    retry,
    edit,

    start(): () => void {
      const offReplaced = connections.onReplaced((hostId, gateway) => {
        const open = current
        if (!open || open.hostId !== hostId) return
        open.detach()
        // The new connection's first open emits no resync: load the session once it opens. It
        // starts with no working ids; the load after the first open sets them from the snapshot.
        open.needsLoad = true
        attach(open, gateway)
      })
      const offDeclined = connections.onDeclined((hostId, declined) => {
        if (current && current.hostId === hostId) onDeclined(current, declined)
      })
      return () => {
        offReplaced()
        offDeclined()
        close()
      }
    },

    /** Shows a stored session; the returned function closes it. */
    open(hostId: HostId, sessionId: string): () => void {
      close()
      const { gateway, release } = connections.acquire(hostId)
      const open: OpenSession = {
        hostId, storedId: sessionId, gateway, detach: () => {}, release,
        needsLoad: true, loading: false, again: false, localPrompts: 0, closed: false
      }
      current = open
      setState({ hostId, sessionId, status: 'loading', transcript: { items: [] }, running: false })
      attach(open, gateway)
      return () => { if (current === open) close() }
    },

    /**
     * Sends a prompt; it shows as sending until the host admits it, and as failed if the host
     * refuses it (§3.3, §4.4 rule 4). Its ordinal is its place among the session's user messages: a
     * refused prompt was never one, so it does not take a place. Resolves whether the host accepted
     * it, so the composer knows whether the draft it became is gone (design 0004 §10).
     */
    async send(text: string): Promise<boolean> {
      const open = current
      const runtimeId = open?.runtimeId
      if (!open || runtimeId === undefined || !text.trim()) return false
      const transcript = getState().transcript
      const ordinal = transcript.items.filter(
        (item): item is UserItem => item.kind === 'user' && item.status !== 'failed'
      ).length
      const id = `u:local:${open.localPrompts++}`
      const item: UserItem = { kind: 'user', id, text, ordinal, status: 'sending' }
      setTranscript(open, { ...transcript, items: [...transcript.items, item] })
      const settle = (status: UserItem['status']) => {
        if (current !== open) return
        const drawn = getState().transcript
        const at = drawn.items.findIndex(candidate => candidate.kind === 'user' && candidate.id === id)
        if (at < 0) return
        setTranscript(open, {
          ...drawn,
          items: drawn.items.map((candidate, index) => {
            if (candidate.kind !== 'user') return candidate
            if (index === at) return { ...candidate, status }
            // The host never stored the refused prompt, so the prompts sent after it move up one
            // place: the next repaint must still match them to their rows by ordinal (§3.3).
            if (status === 'failed' && index > at && candidate.rowId === undefined && candidate.status !== 'failed') {
              return { ...candidate, ordinal: candidate.ordinal - 1 }
            }
            return candidate
          })
        })
      }
      try {
        await open.gateway.request('prompt.submit', {
          session_id: runtimeId, text, submission_id: options.randomId()
        })
        settle(undefined)
        return true
      } catch {
        settle('failed')
        return false
      }
    }
  }
}

export type SessionStore = ReturnType<typeof createSessionStore>
