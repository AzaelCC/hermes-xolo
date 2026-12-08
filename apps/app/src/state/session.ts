// Design 0002 §7.3 and §7.6 (Session), design 0001 §6.4: the open session's transcript.
//
// The store draws what the gateway sends. It loads the session with `session.resume` (by its stored
// id) once the connection is open, and again on `onResync`, on `session.replay_gap` and after the
// connection was rebuilt; each time it adopts the runtime id the answer returns, tells the
// connection which session is shown, and repaints from the returned transcript.
import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import type { HostId } from '@xolo/hermes-client/host'
import type { ConnectionsStore } from './connections'
import { isNotConnected, type Gateway } from './gateway'
import { DECLINED_NOTICE, readPrompt, type DeclinedPrompt } from './prompts'
import { createStore } from './store'
import {
  applyDelta,
  readCompletion,
  readSnapshot,
  streamText,
  turnOf,
  type Snapshot,
  type Stream,
  type TranscriptItem
} from './transcript'

export interface SessionState {
  hostId?: HostId
  /** The stored session id, which stays the same across resumes. */
  sessionId?: string
  title?: string
  status: 'idle' | 'loading' | 'ready' | 'failed'
  items: TranscriptItem[]
  /** A turn is running on the host. */
  running: boolean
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
  stream?: Stream
  closed: boolean
}

export const LOAD_FAILED_NOTICE = 'Xolo could not refresh this session. What is shown may be out of date.'
export const REPLY_FAILED_NOTICE = 'The reply failed. Try sending the message again.'
export const HOST_ERROR_NOTICE = 'The host reported an error in this session.'

const IDLE: SessionState = { status: 'idle', items: [], running: false }

export function createSessionStore(connections: ConnectionsStore, options: { randomId: () => string }) {
  const { getState, setState, subscribe } = createStore<SessionState>(IDLE)
  let current: OpenSession | undefined
  let itemCount = 0
  const nextId = (prefix: string) => `${prefix}-${++itemCount}`

  function update(open: OpenSession, patch: Partial<SessionState>): void {
    if (current === open) setState({ ...getState(), ...patch })
  }

  function setItems(open: OpenSession, change: (items: TranscriptItem[]) => TranscriptItem[]): void {
    update(open, { items: change(getState().items) })
  }

  function addNotice(open: OpenSession, text: string): void {
    setItems(open, items => [...items, { kind: 'notice', id: nextId('notice'), text }])
  }

  function setStreamText(open: OpenSession, stream: Stream, text: string, streaming: boolean): void {
    setItems(open, items => items.map(item => item.id === stream.itemId && item.kind === 'message'
      ? { ...item, text, status: streaming ? 'streaming' : undefined }
      : item))
  }

  function startStream(open: OpenSession, turnId: string | undefined): Stream {
    const stream: Stream = { itemId: nextId('reply'), turnId, segments: [] }
    open.stream = stream
    setItems(open, items => [...items, { kind: 'message', id: stream.itemId, role: 'assistant', text: '', status: 'streaming' }])
    update(open, { running: true })
    return stream
  }

  /** A turn's end, or a new turn that starts before the last one reported its end. */
  function endStream(open: OpenSession, text?: string): void {
    const stream = open.stream
    if (!stream) return
    open.stream = undefined
    const final = text ?? streamText(stream)
    if (final.trim()) setStreamText(open, stream, final, false)
    else setItems(open, items => items.filter(item => item.id !== stream.itemId))
  }

  function apply(open: OpenSession, event: GatewayEvent): void {
    switch (event.type) {
      case 'session.replay_gap':
        void load(open)
        return
      case 'message.start': {
        const turnId = turnOf(event.payload)
        if (open.stream && (turnId === undefined || open.stream.turnId === turnId)) return
        endStream(open)
        startStream(open, turnId)
        return
      }
      case 'message.delta': {
        const stream = open.stream ?? startStream(open, turnOf(event.payload))
        const next = applyDelta(stream, event.payload)
        if (next === stream) return
        open.stream = next
        setStreamText(open, next, streamText(next), true)
        return
      }
      case 'message.complete': {
        const completion = readCompletion(event.payload)
        if (open.stream) endStream(open, completion.text)
        else if (completion.text?.trim()) {
          const text = completion.text
          setItems(open, items => [...items, { kind: 'message', id: nextId('reply'), role: 'assistant', text }])
        }
        update(open, { running: false })
        if (completion.failed) addNotice(open, REPLY_FAILED_NOTICE)
        return
      }
      case 'error':
        addNotice(open, HOST_ERROR_NOTICE)
        return
    }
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
    else if (declined.sessionId === open.runtimeId) addNotice(open, DECLINED_NOTICE[declined.kind])
  }

  /** The snapshot is authoritative: it replaces the transcript. */
  function repaint(open: OpenSession, snapshot: Snapshot): void {
    // Notices keep their place: after the same number of drawn messages as before. A notice that a
    // refresh failed is out of date once one succeeds.
    const notices: Array<{ after: number; item: TranscriptItem }> = []
    // Prompts the host has not admitted yet (or refused); they are not stored, so they are kept.
    // Only user rows beyond those already drawn as sent can be one of them, matched in order: a
    // prompt that merely repeats an earlier one ("yes") is never taken for it. Known gap: when another
    // client posted first while this one was offline, the match stops at its row, and a prompt the
    // host did store also shows as failed. Nothing is lost; scanning ahead instead could drop a prompt
    // when the other client sent the same text.
    const pending: TranscriptItem[] = []
    let drawn = 0
    let drawnUsers = 0
    for (const item of getState().items) {
      if (item.kind === 'notice') {
        if (item.text !== LOAD_FAILED_NOTICE) notices.push({ after: drawn, item })
      } else if (item.status === 'sending' || item.status === 'failed') {
        pending.push(item)
      } else if (item.status !== 'streaming') {
        drawn += 1
        if (item.role === 'user') drawnUsers += 1
      }
    }
    const newUserRows = snapshot.messages.filter(message => message.role === 'user').slice(drawnUsers)
    let match = 0
    const unstored = pending.filter(item => {
      if (item.kind !== 'message' || match >= newUserRows.length || newUserRows[match]?.text !== item.text) return true
      match += 1
      return false
    })
    const items: TranscriptItem[] = []
    const placeNotices = (count: number, last: boolean) => {
      for (const notice of notices) {
        if (notice.after === count || (last && notice.after > count)) items.push(notice.item)
      }
    }
    placeNotices(0, snapshot.messages.length === 0)
    snapshot.messages.forEach((message, index) => {
      items.push({ kind: 'message', id: nextId('message'), role: message.role, text: message.text })
      placeNotices(index + 1, index === snapshot.messages.length - 1)
    })
    // A reply still streaming is not among the stored rows until it completes: keep what has arrived,
    // and let the next deltas continue it.
    const stream = snapshot.running ? open.stream : undefined
    open.stream = stream
    const streaming = stream && getState().items.find(item => item.id === stream.itemId)
    update(open, {
      title: snapshot.title,
      status: 'ready',
      running: snapshot.running,
      items: [...items, ...unstored, ...(streaming ? [streaming] : [])]
    })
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
      const snapshot = readSnapshot(answer)
      if (!snapshot) throw new Error('session.resume answered without session ids')
      open.runtimeId = snapshot.runtimeId
      gateway.setShownSessions([snapshot.runtimeId])
      repaint(open, snapshot)
      open.buffer = undefined
      for (const event of buffer.events) {
        // The snapshot already holds what the host sent up to its last sequence.
        const seen = snapshot.lastSequence !== undefined && event.seq !== undefined && event.seq <= snapshot.lastSequence
        if (event.session_id === snapshot.runtimeId && !seen) apply(open, event)
      }
      for (const declined of buffer.declined) onDeclined(open, declined)
      for (const value of snapshot.prompts) {
        const prompt = readPrompt(value)
        if (prompt) connections.decline(open.hostId, snapshot.runtimeId, prompt)
      }
    } catch (error) {
      if (open.closed || open.gateway !== gateway) return
      // Offline: the next open loads it (and a reconnect's resync asks for it too).
      if (isNotConnected(error)) open.needsLoad = true
      else if (getState().status === 'loading') update(open, { status: 'failed' })
      else addNotice(open, LOAD_FAILED_NOTICE)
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
    open.release()
    current = undefined
    setState(IDLE)
  }

  return {
    getState,
    subscribe,

    start(): () => void {
      const offReplaced = connections.onReplaced((hostId, gateway) => {
        const open = current
        if (!open || open.hostId !== hostId) return
        open.detach()
        // The new connection's first open emits no resync: load the session once it opens.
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
        needsLoad: true, loading: false, again: false, closed: false
      }
      current = open
      setState({ hostId, sessionId, status: 'loading', items: [], running: false })
      attach(open, gateway)
      return () => { if (current === open) close() }
    },

    retry(): void {
      if (current) void load(current)
    },

    /** Sends a prompt; it shows as sending until the host admits it. */
    async send(text: string): Promise<void> {
      const open = current
      const runtimeId = open?.runtimeId
      if (!open || runtimeId === undefined || !text.trim()) return
      const id = nextId('prompt')
      setItems(open, items => [...items, { kind: 'message', id, role: 'user', text, status: 'sending' }])
      const markAs = (status: 'failed' | undefined) => setItems(open, items =>
        items.map(item => (item.id === id && item.kind === 'message' ? { ...item, status } : item)))
      try {
        await open.gateway.request('prompt.submit', { session_id: runtimeId, text, submission_id: options.randomId() })
        markAs(undefined)
      } catch {
        markAs('failed')
      }
    }
  }
}

export type SessionStore = ReturnType<typeof createSessionStore>
