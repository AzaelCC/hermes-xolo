// The demo host's session routes, in Hermes Agent's shapes (design 0004 §3, §4.5, §5–§7, §15):
// `session.list` (live and paged stored), `session.active_list`, `session.transcript` pages for the
// open history, the REST routes for archived rows, one row, search, the mutation snapshot and
// fenced edits, plus the events an edit broadcasts. It runs in memory, with no network and no
// secrets, and shares one state between the gateway and `HostApi.request`.
//
// Every answer and refusal follows the Hermes Agent source files §3 cites at the pinned commit:
//   gateway/session_listing.py, gateway/session_active_list.py, gateway/session_controls.py,
//   gateway/session_stored_reads.py, tui_gateway/change_watcher.py, tui_gateway/prompt_turn.py,
//   hermes_cli/web_routers/sessions.py and hermes_cli/web_server_sessions.py.
import { HermesError, type GatewayEvent, type TranscriptMessage } from '@xolo/hermes-client/gateway'
import { DEMO_CWD } from './fixtures'
import {
  createDemoSessions,
  DEMO_LIVE_STATUS,
  DEMO_PROFILE,
  type DemoLiveStatus,
  type DemoSession
} from './session-data'

export interface DemoHttpResponse {
  status: number
  body: unknown
}

export interface DemoSessionHost {
  /** The session by stored id, or undefined once deleted. */
  find(sessionId: string): DemoSession | undefined
  /** Marks a stored session live, as `session.resume` attaches one. */
  open(sessionId: string): DemoSession | undefined
  /** A new stored session, as `session.create` makes one. */
  create(): DemoSession
  /** `session.list` (scope live by default, or the paged stored picker feed). */
  listSessions(params: Record<string, unknown>): unknown
  /** `session.active_list`: the sessions live in this run. */
  activeList(params: Record<string, unknown>): unknown
  /** `session.transcript`: pages of a stored session's rows from the contract's `StoredTranscriptParams`. */
  transcript(params: Record<string, unknown>): unknown
  /** One REST request, answering as the FastAPI routes do (`{status, body}`). */
  http(method: string, path: string, body?: unknown): DemoHttpResponse
  /** Events the host broadcasts (`sessions.changed`, `session.title`). */
  subscribe(handler: (event: GatewayEvent) => void): () => void
}

/** `hermes_cli/web_server_sessions.py`'s `CLIENT_UPGRADE_REQUIRED` (HTTP 409). */
const CLIENT_UPGRADE_REQUIRED =
  'client_upgrade_required: this app is out of sync (different versions) with the Hermes backend; update the app to edit sessions'

const MAX_TITLE_LENGTH = 100
const CURSOR_MAX_CHARS = 1024
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const BASE64URL_INDEX = new Map(Array.from(BASE64URL, (character, index) => [character, index]))

/** The gateway's refusal of invalid params at the pin (`gateway/session_controls.py` 4001). */
function invalidParams(): HermesError {
  return new HermesError({ kind: 'rpc', code: 4001, message: 'invalid_params' })
}

/** A missing stored session at the pin (`gateway/session_stored_reads.py` not_found). */
function notFound(): HermesError {
  return new HermesError({ kind: 'rpc', code: 4001, message: 'not_found' })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Base64url without padding, for the ASCII JSON cursors `session.list` returns. */
function base64UrlEncode(text: string): string {
  const bytes: number[] = []
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code > 0x7f) throw invalidParams()
    bytes.push(code)
  }
  let out = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0
    const second = bytes[index + 1]
    const third = bytes[index + 2]
    out += BASE64URL[first >> 2] ?? ''
    out += BASE64URL[((first & 0x03) << 4) | ((second ?? 0) >> 4)] ?? ''
    if (second === undefined) break
    out += BASE64URL[((second & 0x0f) << 2) | ((third ?? 0) >> 6)] ?? ''
    if (third === undefined) break
    out += BASE64URL[third & 0x3f] ?? ''
  }
  return out
}

function base64UrlDecode(text: string): string | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) return undefined
  const bytes: number[] = []
  for (let index = 0; index < text.length; index += 4) {
    const first = BASE64URL_INDEX.get(text[index] ?? '')
    const second = BASE64URL_INDEX.get(text[index + 1] ?? '')
    const thirdChar = text[index + 2]
    const fourthChar = text[index + 3]
    if (first === undefined || second === undefined) return undefined
    const third = thirdChar === undefined ? undefined : BASE64URL_INDEX.get(thirdChar)
    const fourth = fourthChar === undefined ? undefined : BASE64URL_INDEX.get(fourthChar)
    if ((thirdChar !== undefined && third === undefined) || (fourthChar !== undefined && fourth === undefined)) {
      return undefined
    }
    bytes.push((first << 2) | (second >> 4))
    if (third === undefined) break
    bytes.push(((second & 0x0f) << 4) | (third >> 2))
    if (fourth === undefined) break
    bytes.push(((third & 0x03) << 6) | fourth)
  }
  let out = ''
  for (const byte of bytes) {
    if (byte > 0x7f) return undefined
    out += String.fromCharCode(byte)
  }
  return out
}

/** A fixed 32-hex digest of a cursor's filters, standing in for the host's sha256 prefix. */
function bindingDigest(binding: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  let h3 = 0x85ebca6b
  let h4 = 0xc2b2ae35
  for (let index = 0; index < binding.length; index++) {
    const code = binding.charCodeAt(index)
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0
    h2 = Math.imul(h2 + code + (index & 0xff), 0x85ebca6b) >>> 0
    h3 = Math.imul(h3 ^ (code + index * 31), 0x9e3779b9) >>> 0
    h4 = Math.imul(h4 + (code ^ (index << 3)), 0xc2b2ae35) >>> 0
  }
  return [h1, h2, h3, h4].map(value => value.toString(16).padStart(8, '0')).join('')
}

function encodeCursor(offset: number, binding: string): string {
  return base64UrlEncode(JSON.stringify(['l1', offset, bindingDigest(binding)]))
}

function decodeCursor(cursor: string, binding: string): number | undefined {
  if (cursor.length > CURSOR_MAX_CHARS) return undefined
  const text = base64UrlDecode(cursor)
  if (text === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed) || parsed.length !== 3) return undefined
  const [tag, offset, held] = parsed
  if (
    tag !== 'l1' ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset >= 2 ** 63 ||
    typeof held !== 'string' ||
    held !== bindingDigest(binding)
  ) {
    return undefined
  }
  return offset
}

function bodyOf(status: number, detail: unknown): DemoHttpResponse {
  return { status, body: { detail } }
}

function decodeQueryPart(part: string): string | undefined {
  try {
    return decodeURIComponent(part.replace(/\+/g, ' '))
  } catch {
    return undefined
  }
}

function parseQuery(query: string): Record<string, string> {
  const params: Record<string, string> = {}
  if (query === '') return params
  for (const pair of query.split('&')) {
    const equals = pair.indexOf('=')
    const rawName = equals === -1 ? pair : pair.slice(0, equals)
    const rawValue = equals === -1 ? '' : pair.slice(equals + 1)
    const name = decodeQueryPart(rawName)
    const value = decodeQueryPart(rawValue)
    if (name === undefined || value === undefined) continue
    if (!(name in params)) params[name] = value
  }
  return params
}

function intQuery(
  query: Record<string, string>,
  name: string,
  fallback: number,
  min: number,
  max: number
): { ok: true; value: number } | { ok: false } {
  const raw = query[name]
  if (raw === undefined) return { ok: true, value: fallback }
  if (!/^-?\d+$/.test(raw)) return { ok: false }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max) return { ok: false }
  return { ok: true, value }
}

function safeDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

function nowSeconds(clock: () => number): number {
  return Math.round(clock() / 1000)
}

function isActive(row: DemoSession, now: number): boolean {
  return now - row.last_active < 300
}

function sortedByLastActive(rows: readonly DemoSession[]): DemoSession[] {
  return [...rows].sort((a, b) => b.last_active - a.last_active || a.id.localeCompare(b.id))
}

function sortedByStartedAt(rows: readonly DemoSession[]): DemoSession[] {
  return [...rows].sort((a, b) => b.started_at - a.started_at || a.id.localeCompare(b.id))
}

function searchableMessages(row: DemoSession): Array<{ role: string; text: string }> {
  if (row.transcript.length > 0) {
    return row.transcript.flatMap(message => {
      const text = messageText(message)
      return text === '' ? [] : [{ role: typeof message.role === 'string' ? message.role : 'assistant', text }]
    })
  }
  return row.preview === '' ? [] : [{ role: 'assistant', text: row.preview }]
}

function messageText(message: TranscriptMessage): string {
  if (typeof message.text === 'string' && message.text !== '') return message.text
  if ('content' in message && typeof message.content === 'string') return message.content
  return ''
}

function searchTerms(query: string): string[] {
  const raw = query.match(/"[^"]+"|\S+/g) ?? []
  const terms = raw
    .map(term => term.replace(/^"|"$/g, '').replace(/\*+$/g, '').trim())
    .filter(term => term !== '' && !['AND', 'OR', 'NOT', 'NEAR'].includes(term.toUpperCase()))
  return terms.length > 0 ? terms : query.trim() === '' ? [] : [query.trim()]
}

function markRanges(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase()
  const ranges: Array<{ start: number; end: number }> = []
  for (const term of terms) {
    const needle = term.toLowerCase()
    if (needle === '') continue
    let from = 0
    for (;;) {
      const at = lower.indexOf(needle, from)
      if (at === -1) break
      ranges.push({ start: at, end: at + needle.length })
      from = at + needle.length
    }
  }
  if (ranges.length === 0) return text
  ranges.sort((a, b) => a.start - b.start || b.end - a.end)
  const merged: Array<{ start: number; end: number }> = []
  for (const range of ranges) {
    const last = merged.at(-1)
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end)
    else merged.push({ ...range })
  }
  let out = ''
  let cursor = 0
  for (const range of merged) {
    out += text.slice(cursor, range.start)
    out += `>>>${text.slice(range.start, range.end)}<<<`
    cursor = range.end
  }
  return out + text.slice(cursor)
}

function snippetFor(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase()
  let at = -1
  let length = 0
  for (const term of terms) {
    const found = lower.indexOf(term.toLowerCase())
    if (found !== -1 && (at === -1 || found < at)) {
      at = found
      length = term.length
    }
  }
  if (at === -1) return text
  const start = Math.max(0, at - 40)
  const end = Math.min(text.length, at + length + 80)
  const excerpt = text.slice(start, end)
  return `${start > 0 ? '...' : ''}${markRanges(excerpt, terms)}${end < text.length ? '...' : ''}`
}

function sanitizeTitle(value: string): string | null {
  const cleaned = value
    // The host's sanitize_title strips control/zero-width/bidi characters, collapses whitespace
    // and normalizes an empty title to null. The common control ranges cover the demo's titles.
    // eslint-disable-next-line no-control-regex -- matching control characters is the point
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufffc\ufff9-\ufffb]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned === '') return null
  if (cleaned.length > MAX_TITLE_LENGTH) {
    throw new RangeError(`Title too long (${cleaned.length} chars, max ${MAX_TITLE_LENGTH})`)
  }
  return cleaned
}

/** One REST row as `SessionListEntry.as_list_row()` plus the endpoint's stamps. */
function restRow(row: DemoSession, now: number): Record<string, unknown> {
  return {
    id: row.id,
    source: row.source,
    title: row.title,
    started_at: row.started_at,
    ended_at: null,
    last_active: row.last_active,
    message_count: row.message_count,
    model: row.model,
    archived: row.archived,
    auto_archived: false,
    pinned: false,
    hidden: false,
    last_read_at: null,
    preview: row.preview,
    unread: false,
    tool_call_count: 0,
    input_tokens: 0,
    output_tokens: 0,
    cwd: null,
    is_active: isActive(row, now),
    profile: DEMO_PROFILE,
    is_default_profile: true
  }
}

/** `_picker_row` in gateway/session_listing.py, the stored `session.list` feed's shape. */
function pickerRow(row: DemoSession, picker: boolean): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: row.id,
    session_id: row.id,
    resolved_id: row.id,
    title: row.title ?? '',
    source: row.source,
    started_at: row.started_at,
    message_count: row.message_count,
    model: row.model,
    running: false
  }
  if (picker) Object.assign(base, pickerFields(row))
  return base
}

/** `fill_picker_fields` in gateway/session_picker_fields.py, on stored and live rows alike. */
function pickerFields(row: DemoSession): Record<string, unknown> {
  return {
    preview: row.preview === '' ? null : row.preview,
    cwd: row.id === 's1' ? DEMO_CWD : null,
    workspace: null,
    git_branch: null,
    last_active_at: row.last_active,
    pinned: false,
    last_reply: null
  }
}

/** The live `session.list` feed's row (gateway/session_controls.py `list_sessions`). */
function liveRow(row: DemoSession, picker: boolean): Record<string, unknown> {
  return {
    session_id: row.id,
    id: row.id,
    title: row.title ?? '',
    source: row.source,
    started_at: row.started_at,
    message_count: row.message_count,
    model: row.model,
    running: row.id in DEMO_LIVE_STATUS,
    ...(picker ? pickerFields(row) : {})
  }
}

/** The `session.active_list` row (gateway/session_active_list.py `_status` and `active_list`). */
function activeRow(
  row: DemoSession,
  status: DemoLiveStatus | 'idle',
  current: boolean
): Record<string, unknown> {
  return {
    current,
    id: row.id,
    last_active: row.started_at,
    message_count: row.message_count,
    model: row.model ?? '',
    preview: '',
    session_key: row.id,
    source: row.source,
    started_at: row.started_at,
    status,
    title: row.title ?? ''
  }
}

interface MutationReceipt {
  digest: string
  result: Record<string, unknown>
}

export function createDemoSessionHost(options: { now?: () => number } = {}): DemoSessionHost {
  const clock = options.now ?? Date.now
  const sessions = new Map<string, DemoSession>()
  for (const row of createDemoSessions(clock())) sessions.set(row.id, row)
  // `authority.sessions`: the sessions live in this run. The mockups' two starts here; resume and
  // create add to it. `session.list`'s live scope and `session.active_list` both read this set.
  const liveSessions = new Set<string>(Object.keys(DEMO_LIVE_STATUS))
  const maxId = Math.max(
    ...Array.from(sessions.keys()).map(id => {
      const match = /^s(\d+)$/.exec(id)
      return match ? Number(match[1]) : 0
    })
  )
  let nextId = maxId + 1
  const receipts = new Map<string, MutationReceipt>()
  const eventHandlers = new Set<(event: GatewayEvent) => void>()
  const profileSeq = new Map<string, number>()
  let broadcastCount = 0

  function emit(event: GatewayEvent): void {
    for (const handler of [...eventHandlers]) handler(event)
  }

  function emitSessionsChanged(change: {
    session_ids?: string[]
    deleted_ids?: string[]
    tree_changed: boolean
  }): void {
    const seq = (profileSeq.get(DEMO_PROFILE) ?? 0) + 1
    profileSeq.set(DEMO_PROFILE, seq)
    const entry: Record<string, unknown> = {
      profile: DEMO_PROFILE,
      seq,
      full_refresh: false,
      tree_changed: change.tree_changed
    }
    if (change.session_ids && change.session_ids.length > 0) entry.session_ids = change.session_ids
    if (change.deleted_ids && change.deleted_ids.length > 0) entry.deleted_ids = change.deleted_ids
    emit({
      type: 'sessions.changed',
      session_id: '',
      payload: {
        profiles: [DEMO_PROFILE],
        changes: [entry],
        broadcast_id: `demo:${++broadcastCount}`
      }
    })
  }

  function emitSessionTitle(row: DemoSession): void {
    emit({
      type: 'session.title',
      session_id: `run-${row.id}`,
      payload: { session_id: row.id, title: row.title ?? '' }
    })
  }

  function listSessions(params: Record<string, unknown>): unknown {
    const allowed = new Set([
      'profile',
      'limit',
      'title',
      'include_hidden',
      'scope',
      'workspace',
      'picker',
      'query',
      'cursor'
    ])
    for (const key of Object.keys(params)) {
      if (!allowed.has(key)) throw invalidParams()
    }
    const rawLimit = params.limit === undefined ? 200 : params.limit
    if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) {
      throw invalidParams()
    }
    const limit = rawLimit
    const scope = params.scope === undefined ? 'live' : params.scope
    if (scope !== 'live' && scope !== 'stored') throw invalidParams()
    const picker = params.picker === undefined ? false : params.picker
    if (typeof picker !== 'boolean') throw invalidParams()
    const includeHidden = params.include_hidden === undefined ? false : params.include_hidden
    if (typeof includeHidden !== 'boolean') throw invalidParams()
    const workspace = params.workspace ?? null
    if (workspace !== null && (typeof workspace !== 'string' || workspace === '')) {
      throw invalidParams()
    }
    if ('title' in params && ('scope' in params || workspace !== null || picker)) {
      throw invalidParams()
    }
    const query = params.query ?? null
    const cursor = params.cursor ?? null
    if (query !== null || cursor !== null) {
      if (scope !== 'stored' || 'title' in params) throw invalidParams()
      if (query !== null && (typeof query !== 'string' || !query.trim() || query.length > 200)) {
        throw invalidParams()
      }
      if (cursor !== null && typeof cursor !== 'string') throw invalidParams()
    }

    if (scope === 'live') {
      const rows = sortedByStartedAt(
        Array.from(sessions.values()).filter(
          row => liveSessions.has(row.id) && (includeHidden || !row.archived)
        )
      )
      return { sessions: rows.slice(0, limit).map(row => liveRow(row, picker)), scope: 'live' }
    }

    if (typeof params.title === 'string' && params.title.trim() !== '') {
      // Title-as-identity lookup (Bots roster); a closest match returns the host's title row shape.
      const wanted = params.title.trim().toLowerCase()
      const found = Array.from(sessions.values()).find(
        row => (row.title ?? '').toLowerCase() === wanted
      )
      if (!found) return { sessions: [], scope: 'stored' }
      return {
        sessions: [
          {
            session_id: found.id,
            id: found.id,
            resolved_id: found.id,
            title: found.title ?? '',
            root_title: found.title ?? '',
            source: found.source,
            started_at: found.started_at,
            message_count: found.message_count,
            running: liveSessions.has(found.id)
          }
        ],
        scope: 'stored'
      }
    }

    let rows = Array.from(sessions.values()).filter(row => !row.archived)
    const trimmedQuery = typeof query === 'string' ? query.trim() : null
    if (trimmedQuery !== null) {
      const needle = trimmedQuery.toLowerCase()
      rows = rows.filter(
        row =>
          (row.title ?? '').toLowerCase().includes(needle) || row.id.toLowerCase().includes(needle)
      )
    }
    rows = sortedByLastActive(rows)
    const binding = JSON.stringify([workspace, trimmedQuery, includeHidden])
    let offset = 0
    if (cursor !== null) {
      const decoded = decodeCursor(cursor, binding)
      if (decoded === undefined) throw invalidParams()
      offset = decoded
    }
    const page = rows.slice(offset, offset + limit)
    const nextOffset = offset + page.length
    const nextCursor =
      nextOffset >= rows.length ? null : encodeCursor(nextOffset, binding)
    return {
      sessions: page.map(row => pickerRow(row, picker)),
      scope: 'stored',
      next_cursor: nextCursor
    }
  }

  function activeList(params: Record<string, unknown>): unknown {
    for (const key of Object.keys(params)) {
      if (key !== 'profile' && key !== 'current_session_id') throw invalidParams()
    }
    const currentSessionId =
      typeof params.current_session_id === 'string' ? params.current_session_id : ''
    const rows: Record<string, unknown>[] = []
    for (const id of liveSessions) {
      const row = sessions.get(id)
      if (!row) continue
      rows.push(activeRow(row, DEMO_LIVE_STATUS[id] ?? 'idle', id === currentSessionId))
    }
    return { sessions: rows }
  }

  function transcript(params: Record<string, unknown>): unknown {
    const allowed = new Set([
      'session_id',
      'profile',
      'subagent_id',
      'cursor',
      'limit',
      'order',
      'inline_images'
    ])
    for (const key of Object.keys(params)) {
      if (!allowed.has(key)) throw invalidParams()
    }
    const sessionId = params.session_id
    if (typeof sessionId !== 'string' || sessionId === '') throw invalidParams()
    const rawLimit = params.limit === undefined ? 100 : params.limit
    if (
      typeof rawLimit !== 'number' ||
      !Number.isInteger(rawLimit) ||
      rawLimit < 1 ||
      rawLimit > 500
    ) {
      throw invalidParams()
    }
    const limit = rawLimit
    const order = params.order === undefined ? 'oldest' : params.order
    if (order !== 'oldest' && order !== 'latest') throw invalidParams()
    const inlineImages = params.inline_images === undefined ? false : params.inline_images
    if (typeof inlineImages !== 'boolean') throw invalidParams()
    const subagentId = params.subagent_id ?? null
    if (subagentId !== null && (typeof subagentId !== 'string' || subagentId === '')) {
      throw invalidParams()
    }
    const rawCursor = params.cursor ?? null
    if (rawCursor !== null && typeof rawCursor !== 'string') throw invalidParams()

    const binding = JSON.stringify(['transcript', sessionId, subagentId, order])
    let pageEdge: number | undefined
    if (rawCursor !== null) {
      const decoded = decodeCursor(rawCursor, binding)
      if (decoded === undefined) throw invalidParams()
      pageEdge = decoded
    }

    const row = sessions.get(sessionId)
    if (!row) throw notFound()
    if (subagentId !== null) {
      // The demo host has no delegated child sessions; the host answers an unknown child.
      return {
        session_id: sessionId,
        rows: [],
        next_cursor: null,
        reset: false,
        subagent_id: subagentId,
        available: false
      }
    }
    const stored = row.transcript.map(message =>
      message.row_kind === undefined ? { ...message, row_kind: 'message' } : message
    )

    if (order === 'latest') {
      // Pages run back from the newest row, `limit` rows at a time, with boundaries wherever the
      // count lands: a page can start inside a turn, as the host's can. The cursor is the index
      // the next older page ends before, so rows added at the end do not shift it.
      const end = pageEdge === undefined ? stored.length : Math.min(pageEdge, stored.length)
      const start = Math.max(0, end - limit)
      const page = stored.slice(start, end)
      if (page.length === 0) {
        return { session_id: sessionId, rows: [], next_cursor: null, reset: false }
      }
      return {
        session_id: sessionId,
        rows: page,
        next_cursor: start === 0 ? null : encodeCursor(start, binding),
        reset: false
      }
    }

    const start = pageEdge ?? 0
    const page = stored.slice(start, start + limit)
    // Oldest order keeps a cursor at the end for polling, as the host does.
    return {
      session_id: sessionId,
      rows: page,
      next_cursor: encodeCursor(start + page.length, binding),
      reset: false
    }
  }

  function listRest(query: Record<string, string>): DemoHttpResponse {
    const archived = query.archived ?? 'exclude'
    if (archived !== 'exclude' && archived !== 'only' && archived !== 'include') {
      return bodyOf(400, 'archived must be one of: exclude, only, include')
    }
    const order = query.order ?? 'created'
    if (order !== 'created' && order !== 'recent') {
      return bodyOf(400, 'order must be one of: created, recent')
    }
    const limit = intQuery(query, 'limit', 20, 0, 100)
    if (!limit.ok) return { status: 422, body: { detail: 'limit must be an integer between 0 and 100' } }
    const offset = intQuery(query, 'offset', 0, 0, Number.MAX_SAFE_INTEGER)
    if (!offset.ok) return { status: 422, body: { detail: 'offset must be a non-negative integer' } }
    const minMessages = intQuery(query, 'min_messages', 0, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
    if (!minMessages.ok) return { status: 422, body: { detail: 'min_messages must be an integer' } }
    const now = nowSeconds(clock)
    let rows = Array.from(sessions.values())
    if (archived === 'only') rows = rows.filter(row => row.archived)
    else if (archived === 'exclude') rows = rows.filter(row => !row.archived)
    if (minMessages.value > 0) rows = rows.filter(row => row.message_count >= minMessages.value)
    rows = order === 'recent' ? sortedByLastActive(rows) : sortedByStartedAt(rows)
    const total = rows.length
    const page = rows.slice(offset.value, offset.value + limit.value)
    return {
      status: 200,
      body: {
        sessions: page.map(row => restRow(row, now)),
        total,
        limit: limit.value,
        offset: offset.value,
        storage: {}
      }
    }
  }

  function detailRest(sessionId: string): DemoHttpResponse {
    const row = sessions.get(sessionId)
    if (!row) return bodyOf(404, 'Session not found')
    return { status: 200, body: restRow(row, nowSeconds(clock)) }
  }

  function snapshotRest(sessionId: string): DemoHttpResponse {
    const row = sessions.get(sessionId)
    return {
      status: 200,
      body: {
        session_id: sessionId,
        exists: row !== undefined,
        runtime_revision: row?.runtime_revision ?? 0,
        runtime_generation: row ? row.runtime_generation : null,
        project_id: null
      }
    }
  }

  function searchResult(
    row: DemoSession,
    now: number,
    snippet: string,
    role: string | null
  ): Record<string, unknown> {
    return {
      session_id: row.id,
      lineage_root: row.id,
      profile: DEMO_PROFILE,
      is_default_profile: true,
      id: row.id,
      source: row.source,
      model: row.model,
      title: row.title,
      started_at: row.started_at,
      ended_at: null,
      last_active: row.last_active,
      is_active: isActive(row, now),
      message_count: row.message_count,
      tool_call_count: 0,
      input_tokens: 0,
      output_tokens: 0,
      preview: row.preview === '' ? null : row.preview,
      parent_session_id: null,
      archived: row.archived,
      snippet,
      role,
      session_started: row.started_at
    }
  }

  function searchRest(query: Record<string, string>): DemoHttpResponse {
    const q = query.q ?? ''
    if (q.trim() === '') return { status: 200, body: { results: [] } }
    if (query.limit !== undefined && !/^-?\d+$/.test(query.limit)) {
      return { status: 422, body: { detail: 'limit must be an integer' } }
    }
    // search_sessions: `safe_limit = max(1, min(int(limit or 20), 100))`; limit=0 falls back to 20.
    const rawLimit = query.limit === undefined ? 20 : Number(query.limit) || 20
    const safeLimit = Math.max(1, Math.min(rawLimit, 100))
    const trimmed = q.trim()
    const needle = trimmed.toLowerCase()
    const terms = searchTerms(trimmed)
    const now = nowSeconds(clock)
    const ordered = sortedByLastActive(Array.from(sessions.values()))
    const seen = new Set<string>()
    const results: Record<string, unknown>[] = []

    const add = (row: DemoSession, snippet: string, role: string | null): void => {
      if (seen.has(row.id) || results.length >= safeLimit) return
      seen.add(row.id)
      results.push(searchResult(row, now, snippet, role))
    }

    // 1. Direct id matches, exact then prefix then substring (search_sessions add ID matches first).
    const idMatches = ordered
      .map(row => ({ row, id: row.id.toLowerCase() }))
      .filter(item => item.id.includes(needle))
      .map((item, index) => ({
        ...item,
        index,
        score: item.id === needle ? 0 : item.id.startsWith(needle) ? 1 : 2
      }))
      .sort((a, b) => a.score - b.score || a.index - b.index)
    for (const { row } of idMatches) {
      if (results.length >= safeLimit) break
      add(row, row.preview !== '' ? row.preview : `Session ID: ${row.id}`, null)
    }

    // 2. Message matches, with the host's FTS snippet markers.
    for (const row of ordered) {
      if (results.length >= safeLimit) break
      if (seen.has(row.id)) continue
      const hit = searchableMessages(row).find(message => {
        const text = message.text.toLowerCase()
        return terms.every(term => text.includes(term.toLowerCase()))
      })
      if (!hit) continue
      add(row, snippetFor(hit.text, terms), hit.role)
    }

    // 3. Title matches fill any remaining slots (title search covers archived rows too).
    if (results.length < safeLimit) {
      for (const row of ordered) {
        if (results.length >= safeLimit) break
        if (seen.has(row.id)) continue
        const title = (row.title ?? '').toLowerCase()
        if (!title.includes(needle)) continue
        add(row, row.preview !== '' ? row.preview : `Session title matched: ${trimmed}`, null)
      }
    }
    return { status: 200, body: { results } }
  }

  function identityFailure(
    requestId: unknown,
    expectedRevision: unknown,
    expectedGeneration: unknown
  ): DemoHttpResponse | undefined {
    if (requestId === undefined && expectedRevision === undefined && expectedGeneration === undefined) {
      return bodyOf(409, CLIENT_UPGRADE_REQUIRED)
    }
    if (requestId === undefined || expectedRevision === undefined) {
      return bodyOf(409, 'mutation_identity_required')
    }
    return undefined
  }

  function applyMutation(
    method: 'PATCH' | 'DELETE',
    sessionId: string,
    requestId: unknown,
    expectedRevision: unknown,
    expectedGeneration: unknown,
    payload: Record<string, unknown>,
    keepPinned = false
  ): DemoHttpResponse {
    const identity = identityFailure(requestId, expectedRevision, expectedGeneration)
    if (identity) return identity
    if (
      typeof requestId !== 'string' ||
      requestId === '' ||
      requestId.length > 1024 ||
      typeof expectedRevision !== 'number' ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 0 ||
      (expectedGeneration !== undefined &&
        (typeof expectedGeneration !== 'number' ||
          !Number.isInteger(expectedGeneration) ||
          expectedGeneration < 0))
    ) {
      return bodyOf(400, 'invalid_params')
    }
    if (method === 'DELETE' && expectedGeneration === undefined) {
      // runtime.py: delete requires expected_generation (invalid_params when omitted).
      return bodyOf(400, 'invalid_params')
    }

    const operation = method === 'DELETE' ? 'delete' : 'sidebar'
    const commandPayload = method === 'DELETE' ? (keepPinned ? { keep_pinned: true } : {}) : payload
    if (method === 'PATCH') {
      if (Object.keys(payload).length === 0) return bodyOf(400, 'invalid_params')
      for (const key of Object.keys(payload)) {
        if (key !== 'title' && key !== 'archived') return bodyOf(400, 'invalid_params')
      }
      if ('title' in payload && typeof payload.title !== 'string') return bodyOf(400, 'invalid_params')
      if ('archived' in payload && typeof payload.archived !== 'boolean') return bodyOf(400, 'invalid_params')
    }

    const key = `gateway.mutation.v1.${sessionId}:${requestId}`
    const digest = JSON.stringify({
      operation,
      payload: commandPayload,
      expected_revision: expectedRevision,
      ...(expectedGeneration !== undefined ? { expected_generation: expectedGeneration } : {})
    })
    const existingReceipt = receipts.get(key)
    if (existingReceipt) {
      if (existingReceipt.digest === digest) {
        return { status: 200, body: { ok: true, ...existingReceipt.result } }
      }
      return bodyOf(409, 'admission_conflict')
    }

    const row = sessions.get(sessionId)
    if (!row) {
      if (method === 'DELETE') {
        // delete_session_endpoint: an absent id is the idempotent success `already_absent`.
        return { status: 200, body: { ok: true, already_absent: true } }
      }
      return bodyOf(404, 'not_found')
    }
    if (row.runtime_revision !== expectedRevision) return bodyOf(409, 'revision_conflict')
    if (
      expectedGeneration !== undefined &&
      row.runtime_generation !== expectedGeneration
    ) {
      return bodyOf(409, 'stale_generation')
    }

    if (method === 'DELETE') {
      if (row.id in DEMO_LIVE_STATUS) return bodyOf(409, 'session_busy')
      sessions.delete(sessionId)
      liveSessions.delete(sessionId)
      const result: Record<string, unknown> = {
        session_id: sessionId,
        revision: expectedRevision + 1,
        execution_generation: expectedGeneration,
        operation: 'delete',
        deleted_ids: [sessionId]
      }
      receipts.set(key, { digest, result })
      emitSessionsChanged({ deleted_ids: [sessionId], tree_changed: true })
      return { status: 200, body: { ok: true, ...result } }
    }

    const hasTitle = 'title' in payload
    const hasArchived = 'archived' in payload
    const titleInput = hasTitle && typeof payload.title === 'string' ? payload.title : undefined
    if (hasTitle && titleInput === undefined) return bodyOf(400, 'invalid_params')
    if (hasArchived && typeof payload.archived !== 'boolean') return bodyOf(400, 'invalid_params')
    const previousArchived = row.archived
    try {
      if (titleInput !== undefined) row.title = sanitizeTitle(titleInput)
    } catch (error) {
      if (error instanceof RangeError) return bodyOf(400, error.message)
      throw error
    }
    if (hasArchived) row.archived = payload.archived === true
    row.runtime_revision += 1
    const result: Record<string, unknown> = {
      session_id: sessionId,
      revision: row.runtime_revision,
      execution_generation: row.runtime_generation,
      operation: 'sidebar'
    }
    if (hasTitle) result.title = row.title
    if (hasArchived) result.archived = row.archived
    receipts.set(key, { digest, result })
    emitSessionsChanged({
      session_ids: [sessionId],
      tree_changed: hasArchived && previousArchived !== row.archived
    })
    if (hasTitle) emitSessionTitle(row)
    return { status: 200, body: { ok: true, ...result } }
  }

  function patchRest(
    sessionId: string,
    body: unknown
  ): DemoHttpResponse {
    if (!isRecord(body)) return { status: 422, body: { detail: 'invalid request body' } }
    const rawRequestId = body.request_id
    const rawRevision = body.expected_revision
    const rawGeneration = body.expected_generation
    if (rawRequestId !== undefined && rawRequestId !== null && typeof rawRequestId !== 'string') {
      return { status: 422, body: { detail: 'request_id must be a string' } }
    }
    if (
      rawRevision !== undefined &&
      rawRevision !== null &&
      (typeof rawRevision !== 'number' || !Number.isInteger(rawRevision) || rawRevision < 0)
    ) {
      return { status: 422, body: { detail: 'expected_revision must be a non-negative integer' } }
    }
    if (
      rawGeneration !== undefined &&
      rawGeneration !== null &&
      (typeof rawGeneration !== 'number' || !Number.isInteger(rawGeneration) || rawGeneration < 0)
    ) {
      return { status: 422, body: { detail: 'expected_generation must be a non-negative integer' } }
    }
    const rawTitle = body.title
    const rawArchived = body.archived
    if (rawTitle !== undefined && rawTitle !== null && typeof rawTitle !== 'string') {
      return { status: 422, body: { detail: 'title must be a string' } }
    }
    if (rawArchived !== undefined && rawArchived !== null && typeof rawArchived !== 'boolean') {
      return { status: 422, body: { detail: 'archived must be a boolean' } }
    }
    const payload: Record<string, unknown> = {}
    if (rawTitle !== undefined && rawTitle !== null) payload.title = rawTitle
    if (rawArchived !== undefined && rawArchived !== null) payload.archived = rawArchived
    return applyMutation(
      'PATCH',
      sessionId,
      rawRequestId ?? undefined,
      rawRevision ?? undefined,
      rawGeneration ?? undefined,
      payload
    )
  }

  function deleteRest(sessionId: string, query: Record<string, string>): DemoHttpResponse {
    if (query.expected_revision !== undefined && !/^-?\d+$/.test(query.expected_revision)) {
      return { status: 422, body: { detail: 'expected_revision must be an integer' } }
    }
    if (query.expected_generation !== undefined && !/^-?\d+$/.test(query.expected_generation)) {
      return { status: 422, body: { detail: 'expected_generation must be an integer' } }
    }
    const expectedRevision =
      query.expected_revision === undefined ? undefined : Number(query.expected_revision)
    const expectedGeneration =
      query.expected_generation === undefined ? undefined : Number(query.expected_generation)
    const keepPinned = query.keep_pinned === 'true' || query.keep_pinned === '1'
    return applyMutation(
      'DELETE',
      sessionId,
      query.request_id,
      expectedRevision,
      expectedGeneration,
      {},
      keepPinned
    )
  }

  function http(method: string, requestPath: string, body?: unknown): DemoHttpResponse {
    const queryAt = requestPath.indexOf('?')
    const path = queryAt === -1 ? requestPath : requestPath.slice(0, queryAt)
    const query = parseQuery(queryAt === -1 ? '' : requestPath.slice(queryAt + 1))
    const segments = path.split('/').slice(1).map(safeDecode)
    const parts: string[] = []
    for (const segment of segments) {
      if (segment === undefined) return bodyOf(400, 'invalid_params')
      parts.push(segment)
    }
    if (parts[0] !== 'api' || parts[1] !== 'sessions') return bodyOf(404, 'Not Found')
    if (parts.length === 2) {
      if (method === 'GET') return listRest(query)
      return bodyOf(405, 'Method Not Allowed')
    }
    if (parts.length === 3 && parts[2] === 'search') {
      if (method === 'GET') return searchRest(query)
      return bodyOf(405, 'Method Not Allowed')
    }
    if (parts.length === 3 && parts[2] !== undefined) {
      const sessionId = parts[2]
      if (method === 'GET') return detailRest(sessionId)
      if (method === 'PATCH') return patchRest(sessionId, body)
      if (method === 'DELETE') return deleteRest(sessionId, query)
      return bodyOf(405, 'Method Not Allowed')
    }
    if (parts.length === 4 && parts[3] === 'mutation-snapshot' && parts[2] !== undefined) {
      if (method === 'GET') return snapshotRest(parts[2])
      return bodyOf(405, 'Method Not Allowed')
    }
    return bodyOf(404, 'Not Found')
  }

  function createSession(): DemoSession {
    const at = nowSeconds(clock)
    const id = `s${nextId++}`
    const row: DemoSession = {
      id,
      title: null,
      preview: '',
      source: 'local',
      started_at: at,
      last_active: at,
      message_count: 0,
      model: 'demo-model',
      archived: false,
      transcript: [],
      runtime_revision: 0,
      runtime_generation: 0
    }
    sessions.set(id, row)
    liveSessions.add(id)
    return row
  }

  return {
    find: sessionId => sessions.get(sessionId),
    open: sessionId => {
      const row = sessions.get(sessionId)
      if (row) liveSessions.add(sessionId)
      return row
    },
    create: createSession,
    listSessions,
    activeList,
    transcript,
    http,
    subscribe: handler => {
      eventHandlers.add(handler)
      return () => { eventHandlers.delete(handler) }
    }
  }
}
