// Reading the part of a `session.create` or `session.resume` answer that is not the transcript:
// the runtime and stored ids, the title and the pending prompts. The rows and the running turn are
// `readSessionSnapshot`'s (design 0005 §4.4). Answers are read defensively: a field the host omits
// or sends in another shape is skipped, never fatal.

import { isRecord } from './guards'
import { readSessionSnapshot, type SessionSnapshot } from './repaint'

export interface SessionAnswer {
  /** The runtime session id the session's events carry; it can change on every resume. */
  runtimeId: string
  /** The stored session id, which stays the same across resumes. */
  storedId: string
  title?: string
  /** The host's pending approvals and questions, for the store to decline (design 0002 §7.7). */
  prompts: unknown[]
  snapshot: SessionSnapshot
}

/**
 * The answer of `session.create` or `session.resume`, or undefined when it carries no ids or no
 * transcript to rebuild from. An empty transcript is an empty `messages` array: a missing one is
 * not a snapshot (`readSessionSnapshot`).
 */
export function readSessionAnswer(value: unknown): SessionAnswer | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.session_id !== 'string' || typeof value.stored_session_id !== 'string') return undefined
  const snapshot = readSessionSnapshot(value)
  if (snapshot === undefined) return undefined
  const answer: SessionAnswer = {
    runtimeId: value.session_id,
    storedId: value.stored_session_id,
    prompts: Array.isArray(value.prompts) ? value.prompts : [],
    snapshot
  }
  const title = isRecord(value.info) ? value.info.title : undefined
  if (typeof title === 'string' && title !== '') answer.title = title
  return answer
}
