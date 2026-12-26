// Design 0004 §4.1: one row of the session list, read defensively from either shape the host
// returns, a `session.list` row or an `/api/sessions` row.
import type { SessionRow } from '@xolo/data'

export const UNTITLED = 'Untitled session'
const TITLE_FROM_PREVIEW_MAX = 80

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** Hermes Agent reports times in epoch seconds; the cache stores milliseconds. */
function epochMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
}

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined

/** The first line with text, cut by code point so no character is split. */
function titleFromPreview(preview: string): string {
  const line = preview.trim().split(/\r?\n/, 1)[0] ?? ''
  return Array.from(line).slice(0, TITLE_FROM_PREVIEW_MAX).join('').trim()
}

/** Undefined for a row without an id. */
export function sessionRowFrom(raw: unknown): SessionRow | undefined {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) return undefined
  const title = optionalText(raw.title)
  const first = optionalText(raw.preview)
  const preview = optionalText(raw.last_reply) ?? first
  const count = raw.message_count
  return {
    sessionId: raw.id,
    title: title ?? ((first && titleFromPreview(first)) || UNTITLED),
    untitled: title === undefined,
    ...(preview === undefined ? {} : { preview }),
    // `session.list` says `last_active_at`; the REST rows say `last_active`.
    lastActiveAt: epochMs(raw.last_active_at) ?? epochMs(raw.last_active) ?? epochMs(raw.started_at) ?? 0,
    messageCount: typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : 0,
    archived: raw.archived === true
  }
}

/** The rows of a `session.list` answer; a row without an id is skipped. */
export function readSessionList(value: unknown): SessionRow[] {
  const sessions = isRecord(value) && Array.isArray(value.sessions) ? value.sessions : []
  return sessions.flatMap(raw => sessionRowFrom(raw) ?? [])
}

/** Most recent activity first, ties by id (design 0004 §4.2). */
export function compareRows(a: SessionRow, b: SessionRow): number {
  return b.lastActiveAt - a.lastActiveAt || a.sessionId.localeCompare(b.sessionId)
}
