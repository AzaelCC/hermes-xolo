// Reading what the gateway sends about one session: the `session.resume` snapshot and the streamed
// reply (`message.start`, `message.delta`, `message.complete`). Frames are read defensively:
// unknown fields are ignored and a malformed frame is skipped, never fatal (ARCHITECTURE.md).

export type Role = 'user' | 'assistant'

export type TranscriptItem =
  | {
      kind: 'message'
      id: string
      role: Role
      text: string
      /** streaming: the reply is arriving. sending / failed: a prompt not yet admitted by the host. */
      status?: 'streaming' | 'sending' | 'failed'
    }
  | { kind: 'notice'; id: string; text: string }

export interface Snapshot {
  /** The runtime session id that later events carry; it can change on every resume. */
  runtimeId: string
  storedId: string
  title?: string
  messages: Array<{ role: Role; text: string }>
  /** The last event sequence the snapshot reflects: an event at or before it is already drawn. */
  lastSequence?: number
  running: boolean
  prompts: unknown[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** A message's text: `text`, else string `content`, else the text parts of a content array. */
function messageText(message: Record<string, unknown>): string {
  if (typeof message.text === 'string') return message.text
  if (typeof message.content === 'string') return message.content
  if (Array.isArray(message.content)) {
    return message.content
      .map(part => (isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
      .join('')
  }
  return ''
}

/**
 * The answer of `session.create` or `session.resume`, or undefined when it lacks the ids. The
 * transcript is the stored rows: a reply still streaming is not among them until it completes.
 */
export function readSnapshot(value: unknown): Snapshot | undefined {
  if (!isRecord(value) || typeof value.session_id !== 'string' || typeof value.stored_session_id !== 'string') {
    return undefined
  }
  const rows = Array.isArray(value.messages) ? value.messages : []
  const messages: Snapshot['messages'] = []
  for (const row of rows) {
    if (!isRecord(row) || (row.role !== 'user' && row.role !== 'assistant')) continue
    const text = messageText(row)
    // An assistant row that only calls tools has no text to show in Phase 0.
    if (text.trim()) messages.push({ role: row.role, text })
  }
  return {
    runtimeId: value.session_id,
    storedId: value.stored_session_id,
    title: isRecord(value.info) && typeof value.info.title === 'string' && value.info.title ? value.info.title : undefined,
    messages,
    lastSequence: typeof value.last_sequence === 'number' ? value.last_sequence : undefined,
    running: value.running === true,
    prompts: Array.isArray(value.prompts) ? value.prompts : []
  }
}

/** The reply being streamed: its text per segment, so a chunk sent again is applied once. */
export interface Stream {
  itemId: string
  turnId?: string
  segments: string[]
}

export const streamText = (stream: Stream): string => stream.segments.join('')

/**
 * Applies one `message.delta`. A prompt turn stamps `segment` and `offset` (UTF-16 code units of the
 * segment already sent); a chunk the stream already holds is dropped, and the part of a chunk that
 * overlaps is trimmed. A chunk past a gap is appended as is: `message.complete` carries the whole
 * reply and replaces it.
 */
export function applyDelta(stream: Stream, payload: unknown): Stream {
  if (!isRecord(payload) || typeof payload.text !== 'string' || payload.text === '') return stream
  const last = Math.max(0, stream.segments.length - 1)
  const segment = typeof payload.segment === 'number' && payload.segment >= 0 ? payload.segment : last
  if (segment < last) return stream
  const segments = [...stream.segments]
  while (segments.length <= segment) segments.push('')
  const held = segments[segment] ?? ''
  const offset = typeof payload.offset === 'number' && payload.offset >= 0 ? payload.offset : held.length
  const text = offset < held.length ? payload.text.slice(held.length - offset) : payload.text
  if (!text) return stream
  segments[segment] = held + text
  return { ...stream, segments }
}

/** `message.start`'s turn, when it names one. */
export function turnOf(payload: unknown): string | undefined {
  return isRecord(payload) && typeof payload.turn_id === 'string' ? payload.turn_id : undefined
}

export interface Completion {
  text?: string
  failed: boolean
}

/** `message.complete`: the whole reply's text, and whether the turn failed. */
export function readCompletion(payload: unknown): Completion {
  if (!isRecord(payload)) return { failed: false }
  const failed = payload.status === 'error' || (typeof payload.error === 'string' && payload.error !== '')
  return { text: typeof payload.text === 'string' ? payload.text : undefined, failed }
}
