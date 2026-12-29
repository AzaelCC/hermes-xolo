// Rebuilding the transcript after a reconnect (design 0005 §4.4, R62). The store calls
// `session.resume`, and `repaint` turns its answer into items: the stored rows are authoritative,
// but what only live events carried (tool output, durations, delegated tasks, timings) and the ids
// of what is already drawn survive, so the feed (§5.1) sends only what changed and the list keeps
// its scroll position. Pure and platform-free, like the rest of the folder.
//
import type { GatewayEvent, TranscriptMessage } from '@xolo/hermes-client/gateway'
import { renameTurn } from './actions'
import { applyEvent, nextNoticeNumber, nextTurnId } from './events'
import { isRecord } from './guards'
import { itemsFromHistory } from './history'
import type {
  ItemId,
  NoticeItem,
  OpenTurn,
  ReasoningPart,
  TextPart,
  ToolPart,
  TranscriptItem,
  TranscriptState,
  TurnError,
  TurnItem,
  TurnPart,
  UserItem
} from './model'

/** What `session.resume` says about a turn the host holds outside its stored rows. */
export interface InflightSnapshot {
  /** Every `message.delta` text of the turn so far, across segments (the host appends them). */
  assistant: string
  /** The host's failure message when it kept a failed turn for a client that was away (§4.3, case 3). */
  error?: string
  /** `error_surface.retryable`. */
  retryable?: boolean
}

/** The part of a `session.resume` answer the transcript is rebuilt from. */
export interface SessionSnapshot {
  /** The stored rows, oldest first: the whole session, so the first user row is ordinal 0. */
  rows: readonly TranscriptMessage[]
  /** A turn is running on the host. */
  running: boolean
  inflight?: InflightSnapshot
  /** The last event sequence the snapshot reflects: an event at or before it is already in it. */
  lastSequence?: number
  /** When the running turn started, in epoch ms (the host sends Unix seconds). */
  turnStartedAt?: number
}

const isRow = (value: unknown): value is TranscriptMessage =>
  isRecord(value) && typeof value.role === 'string'

function inflightOf(value: unknown): InflightSnapshot | undefined {
  if (!isRecord(value)) return undefined
  const inflight: InflightSnapshot = {
    assistant: typeof value.assistant === 'string' ? value.assistant : ''
  }
  if (typeof value.error === 'string' && value.error.trim() !== '') inflight.error = value.error
  const surface = value.error_surface
  if (isRecord(surface) && typeof surface.retryable === 'boolean') inflight.retryable = surface.retryable
  return inflight
}

/**
 * The snapshot in a `session.resume` answer, or undefined when the answer holds no rows to rebuild
 * from (an empty transcript is an empty `messages` array, so a missing one is not a snapshot). The
 * ids, title and open requests are the store's to read. Read defensively: a field the host omits
 * or sends in another shape is skipped, never fatal.
 */
export function readSessionSnapshot(value: unknown): SessionSnapshot | undefined {
  if (!isRecord(value) || !Array.isArray(value.messages)) return undefined
  const snapshot: SessionSnapshot = {
    rows: value.messages.filter(isRow),
    running: value.running === true
  }
  const inflight = inflightOf(value.inflight)
  if (inflight !== undefined) snapshot.inflight = inflight
  const sequence = value.last_sequence
  if (typeof sequence === 'number' && Number.isFinite(sequence)) snapshot.lastSequence = sequence
  const started = value.turn_started_at
  if (typeof started === 'number' && Number.isFinite(started) && started > 0) {
    snapshot.turnStartedAt = Math.round(started * 1000)
  }
  return snapshot
}

/** Plain-JSON equality, ignoring keys whose value is undefined. */
function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameJson(value, right[index]))
    )
  }
  if (!isRecord(left) || !isRecord(right)) return false
  const keys = Object.keys(left).filter(key => left[key] !== undefined)
  const others = Object.keys(right).filter(key => right[key] !== undefined)
  return keys.length === others.length && keys.every(key => sameJson(left[key], right[key]))
}

/** Sets `key` on `target` from `source` when `target` lacks it. */
function fill<T extends object, K extends keyof T>(target: T, source: T, key: K): void {
  if (target[key] === undefined && source[key] !== undefined) target[key] = source[key]
}

// --- Rule 6: ids keep their values (§3.3) -----------------------------------------------------

/**
 * Gives each rebuilt user message the id of the drawn one with the same ordinal and text (§3.3).
 * That is how a message sent from this device, drawn as `u:local:<n>`, keeps its id once the host
 * has stored it under `u:<rowId>`. An id is never carried onto another rebuilt message's own id.
 */
function withDrawnUserIds(
  rebuilt: readonly TranscriptItem[],
  drawn: readonly TranscriptItem[]
): { items: TranscriptItem[]; claimed: Set<ItemId> } {
  const drawnUsers = drawn.filter((item): item is UserItem => item.kind === 'user')
  const ownIds = new Set(rebuilt.filter(item => item.kind === 'user').map(item => item.id))
  const claimed = new Set<ItemId>()
  const items = rebuilt.map((item): TranscriptItem => {
    if (item.kind !== 'user') return item
    const match = drawnUsers.find(
      candidate =>
        !claimed.has(candidate.id) && candidate.ordinal === item.ordinal && candidate.text === item.text
    )
    if (match === undefined) return item
    if (match.id === item.id) {
      claimed.add(match.id)
      return item
    }
    if (ownIds.has(match.id)) return item
    claimed.add(match.id)
    return { ...item, id: match.id }
  })
  return { items, claimed }
}

/** Names each turn after the user message it follows, as `itemsFromHistory` does (§3.3). */
function withTurnIdsFromUsers(items: readonly TranscriptItem[]): TranscriptItem[] {
  let userId: ItemId | undefined
  let turns = 0
  return items.map((item): TranscriptItem => {
    if (item.kind === 'user') {
      userId = item.id
      turns = 0
      return item
    }
    if (item.kind !== 'turn') return item
    const id = `${userId ?? 'start'}/turn/${turns++}`
    return id === item.id ? item : renameTurn(item, id)
  })
}

// --- Rule 2: live details survive ---------------------------------------------------------------

/** The details a stored tool row lacks: only live events carried them (§4.1, §4.4). */
const LIVE_TOOL_DETAILS = [
  'summary',
  'output',
  'diff',
  'imagePath',
  'argsText',
  'durationS',
  'startedAt',
  'tasks'
] as const

function withLiveTool(part: ToolPart, live: ToolPart): ToolPart {
  const next: ToolPart = { ...part }
  for (const key of LIVE_TOOL_DETAILS) fill(next, live, key)
  // A stored row says only that the call ran: a failure is something this device saw.
  if (live.state === 'failed') next.state = 'failed'
  return next
}

function withLiveReasoning(part: ReasoningPart, live: ReasoningPart): ReasoningPart {
  const next: ReasoningPart = { ...part }
  fill(next, live, 'startedAt')
  fill(next, live, 'endedAt')
  return next
}

/**
 * Copies the live-only details of the drawn items onto the rebuilt ones with the same id. A tool
 * part is matched by its id wherever it was drawn, so a turn renamed since keeps them; a reasoning
 * part and a turn's timings are matched inside the turn of the same id. A part the snapshot no
 * longer has was truncated or never stored: nothing is copied for it, because only the rebuilt
 * parts are visited.
 */
function withLiveDetails(
  rebuilt: readonly TranscriptItem[],
  drawn: readonly TranscriptItem[]
): TranscriptItem[] {
  const drawnTurns = new Map<ItemId, TurnItem>()
  const drawnTools = new Map<string, ToolPart>()
  for (const item of drawn) {
    if (item.kind !== 'turn') continue
    drawnTurns.set(item.id, item)
    for (const part of item.parts) if (part.kind === 'tool') drawnTools.set(part.id, part)
  }

  return rebuilt.map((item): TranscriptItem => {
    if (item.kind !== 'turn') return item
    const live = drawnTurns.get(item.id)
    const parts = item.parts.map((part): TurnPart => {
      if (part.kind === 'tool') {
        const drawnTool = drawnTools.get(part.id)
        return drawnTool === undefined ? part : withLiveTool(part, drawnTool)
      }
      if (part.kind === 'reasoning') {
        const drawnPart = live?.parts.find(candidate => candidate.id === part.id)
        return drawnPart?.kind === 'reasoning' ? withLiveReasoning(part, drawnPart) : part
      }
      return part
    })
    const next: TurnItem = { ...item, parts }
    if (live !== undefined) {
      // `turnId` is what a replayed `message.start` is recognised by (§4.2).
      fill(next, live, 'turnId')
      fill(next, live, 'startedAt')
      fill(next, live, 'endedAt')
    }
    return next
  })
}

// --- Rule 3 and §4.3 case 3: the turn the host holds outside its rows ---------------------------

const textOfParts = (parts: readonly TurnPart[]): string =>
  parts.map(part => (part.kind === 'text' ? part.text : '')).join('')

/**
 * The host's segment the text after what the client holds is in, when the cursor says: the one
 * being streamed, or the next one when an interim sealed it (the host counts the interims before a
 * delta). A guess where a delta was lost; the first live delta settles it (`OpenTurn.guessed`).
 */
function segmentAfter(open: OpenTurn | undefined): number | undefined {
  if (open?.segment === undefined) return undefined
  return open.sealed === true ? open.segment + 1 : open.segment
}

/**
 * The turn's text brought up to `assistant`, the host's accumulation of every delta of the turn
 * (rule 3). When the turn already holds a prefix of it, only the rest is added: to the last part
 * when that is text, else as a new text part after it. When the turn holds something else, which
 * a lost stretch of deltas leaves, a turn whose only text part is its last part takes `assistant`
 * whole; any other keeps what it has, and `message.complete` replaces the last reply (§4.4).
 */
function withInflightText(
  turn: TurnItem,
  assistant: string,
  open: OpenTurn | undefined,
  streaming: boolean
): TurnItem {
  const textParts = turn.parts.filter((part): part is TextPart => part.kind === 'text')
  const held = textOfParts(turn.parts)
  if (assistant.length <= held.length) return turn

  const last = turn.parts[turn.parts.length - 1]
  if (assistant.startsWith(held)) {
    const rest = assistant.slice(held.length)
    // An interim sealed the last part: the rest is the next one (R33).
    if (last?.kind === 'text' && open?.sealed !== true) {
      return { ...turn, parts: [...turn.parts.slice(0, -1), { ...last, text: last.text + rest, streaming }] }
    }
    const previous = textParts[textParts.length - 1]
    const part: TextPart = {
      kind: 'text',
      id: `${turn.id}/text/${Math.max(open?.textParts ?? 0, textParts.length)}`,
      segment: segmentAfter(open) ?? previous?.segment ?? 0,
      text: rest,
      streaming
    }
    return { ...turn, parts: [...turn.parts, part] }
  }

  // Only when nothing follows it: text put before a tool row would be out of its place.
  if (textParts.length !== 1 || last?.kind !== 'text') return turn
  return { ...turn, parts: [...turn.parts.slice(0, -1), { ...last, text: assistant, streaming }] }
}

/** The turn a failure leaves: nothing in it is still streaming or running. */
function settledForFailure(parts: TurnPart[]): TurnPart[] {
  return parts.map((part): TurnPart => {
    if (part.kind === 'tool') return part.state === 'running' ? { ...part, state: 'done' } : part
    return part.streaming ? { ...part, streaming: false } : part
  })
}

/** The index of the turn after the last user message, when there is one (a turn the rows hold in part). */
function trailingTurnAt(items: readonly TranscriptItem[]): number {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item?.kind === 'turn') return index
    if (item?.kind === 'user') return -1
  }
  return -1
}

/**
 * The bookkeeping live events need to carry on with `turn`. `added` is that a text part was just
 * added to it, `guessed` that the snapshot's text was (`OpenTurn.guessed`).
 */
function openTurnFor(
  turn: TurnItem,
  previous: OpenTurn | undefined,
  added: boolean,
  guessed: boolean
): OpenTurn {
  const textParts = turn.parts.filter((part): part is TextPart => part.kind === 'text')
  const reasoningParts = turn.parts.filter(part => part.kind === 'reasoning').length
  const same = previous?.id === turn.id ? previous : undefined
  const open: OpenTurn = {
    id: turn.id,
    textParts: Math.max(same?.textParts ?? 0, textParts.length),
    reasoningParts: Math.max(same?.reasoningParts ?? 0, reasoningParts)
  }
  if (turn.turnId !== undefined) open.turnId = turn.turnId
  const lastSegment = textParts[textParts.length - 1]?.segment
  const segment = added ? lastSegment : (same?.segment ?? lastSegment)
  if (segment !== undefined) open.segment = segment
  // Until a delta places the boundary, a repaint that adds nothing keeps the guess open.
  if (guessed || same?.guessed === true) open.guessed = true
  // A text part started after the interim: the next text continues it.
  if (same?.sealed !== undefined) open.sealed = same.sealed && !added
  return open
}

/**
 * The turn the snapshot's `inflight` continues, with its place in `stored` (-1 when it is not
 * there): the one the client has been building; for a failure, a turn this device saw fail; else
 * the turn the rows hold in part. None when there is no such turn.
 */
function turnToContinue(
  stored: readonly TranscriptItem[],
  state: TranscriptState,
  failure: string | undefined,
  assistant: string
): { turn?: TurnItem; at: number } {
  const placeOf = (turn: TurnItem): { turn: TurnItem; at: number } => ({
    turn,
    at: stored.findIndex(item => item.id === turn.id)
  })

  const open = state.openTurn
  const drawnOpen = open === undefined
    ? undefined
    : state.items.find((item): item is TurnItem => item.kind === 'turn' && item.id === open.id)
  if (drawnOpen !== undefined) return placeOf(drawnOpen)

  const trailing = trailingTurnAt(stored)
  const candidate = stored[trailing]
  if (failure !== undefined) {
    // A `message.complete` this device saw closed the turn, so none is open, but the host keeps a
    // failed turn for a client that was away, and the rows may not hold it: what was drawn is more
    // than the snapshot's text.
    const newId = nextTurnId(stored)
    const seen = state.items.find(
      (item): item is TurnItem =>
        item.kind === 'turn' && item.state === 'failed' && (item.id === candidate?.id || item.id === newId)
    )
    if (seen !== undefined) return placeOf(seen)
  }
  // The rows hold the turn in part when what they have of its text is what the host streamed, or
  // when it ends on a call: a finished turn ends on its reply, and a stored row's text can differ
  // from the deltas it was streamed as.
  if (
    candidate?.kind === 'turn' &&
    (assistant.startsWith(textOfParts(candidate.parts)) ||
      candidate.parts[candidate.parts.length - 1]?.kind === 'tool')
  ) {
    return { turn: candidate, at: trailing }
  }
  return { at: -1 }
}

/**
 * Brings the running turn (rule 3) or the failed one the host kept (§4.3, case 3) into `stored`.
 * The turn the client has been building is kept with what arrived; failing that, the turn the rows
 * hold in part, or a new one. Only a turn the snapshot says runs or failed is kept: a drawn turn
 * the snapshot does not mention is gone, or finished and stored.
 */
function withInflightTurn(
  stored: TranscriptItem[],
  state: TranscriptState,
  snapshot: SessionSnapshot
): { items: TranscriptItem[]; openTurn?: OpenTurn } {
  const failure = snapshot.inflight?.error
  const running = snapshot.running && failure === undefined
  if (!running && failure === undefined) return { items: stored }

  const assistant = snapshot.inflight?.assistant ?? ''
  const open = state.openTurn
  const found = turnToContinue(stored, state, failure, assistant)
  const base: TurnItem =
    found.turn ?? { kind: 'turn', id: nextTurnId(stored), state: 'running', parts: [], rowIds: [] }
  const at = found.at

  let turn: TurnItem
  let guessed = false
  if (failure !== undefined) {
    // What the host says is shown as it is; a turn already failed (a stored `failed_turn` row, or
    // a `message.complete` this device saw) has said it.
    turn = base.state === 'failed' ? base : withInflightText(base, assistant, open, false)
    if (turn.state !== 'failed') {
      const retryable = snapshot.inflight?.retryable
      const error: TurnError = retryable === undefined ? { message: failure } : { message: failure, retryable }
      turn = { ...turn, state: 'failed', error, parts: settledForFailure(turn.parts) }
    }
  } else {
    const resumed: TurnItem = { ...base, state: 'running' }
    turn = withInflightText(resumed, assistant, open, true)
    guessed = turn.parts !== resumed.parts
    // Text the host streamed since is newer than the status this device last heard (§6.11).
    if (guessed) delete turn.status
    // After a reconnect the clock is the host's (§6.11).
    if (snapshot.turnStartedAt !== undefined) turn = { ...turn, startedAt: snapshot.turnStartedAt }
  }

  const items = at >= 0 ? stored.map((item, index) => (index === at ? turn : item)) : [...stored, turn]
  const added = turn.parts.length > base.parts.length
  return running ? { items, openTurn: openTurnFor(turn, open, added, guessed) } : { items }
}

// --- Rule 4: prompts the host has not admitted --------------------------------------------------

/**
 * The drawn messages the snapshot does not hold, still `sending` or `failed`: they stay after the
 * rows, as Phase 0's did, numbered after the last stored user message. A prompt the host stored
 * was matched by ordinal and text in `withDrawnUserIds` and is a stored message now. Known gap, as
 * in Phase 0: when another client posted first while this one was offline, the match stops at its
 * row, and a prompt the host did store also shows as failed. Nothing is lost.
 */
function unadmittedPrompts(
  drawn: readonly TranscriptItem[],
  claimed: ReadonlySet<ItemId>,
  stored: readonly TranscriptItem[]
): UserItem[] {
  let ordinal = 0
  for (const item of stored) if (item.kind === 'user') ordinal = Math.max(ordinal, item.ordinal + 1)
  const prompts: UserItem[] = []
  for (const item of drawn) {
    if (item.kind !== 'user' || item.status === undefined || claimed.has(item.id)) continue
    prompts.push(item.ordinal === ordinal ? item : { ...item, ordinal })
    ordinal++
  }
  return prompts
}

// --- Notices ------------------------------------------------------------------------------------

/**
 * Gives the notices the rows rebuilt the ids of the drawn ones with the same text, in order, and
 * a new id to the rest. A drawn notice no row accounts for (the host's `error`, a refresh that
 * failed) is a live one and is returned to be kept where it was. Ids stay unique: a new one
 * follows every id already drawn (§3.3).
 */
function withDrawnNoticeIds(
  rebuilt: readonly TranscriptItem[],
  drawn: readonly TranscriptItem[]
): { items: TranscriptItem[]; live: NoticeItem[] } {
  const drawnNotices = drawn.filter((item): item is NoticeItem => item.kind === 'notice')
  let next = nextNoticeNumber(drawnNotices)
  const unmatched = new Set(drawnNotices)
  const items = rebuilt.map((item): TranscriptItem => {
    if (item.kind !== 'notice') return item
    const match = drawnNotices.find(
      candidate => unmatched.has(candidate) && candidate.text === item.text && candidate.tone === item.tone
    )
    if (match === undefined) return { ...item, id: `notice:${next++}` }
    unmatched.delete(match)
    return match.id === item.id ? item : { ...item, id: match.id }
  })
  return { items, live: drawnNotices.filter(notice => unmatched.has(notice)) }
}

/**
 * Puts each live notice back after the nearest item drawn before it that is still there, or at the
 * start when it was first, or at the end when nothing before it survived.
 */
function withLiveNotices(
  items: TranscriptItem[],
  live: readonly NoticeItem[],
  drawn: readonly TranscriptItem[]
): TranscriptItem[] {
  const placed = [...items]
  for (const notice of live) {
    const drawnAt = drawn.indexOf(notice)
    let after = -1
    for (let before = drawnAt - 1; before >= 0 && after < 0; before--) {
      const id = drawn[before]?.id
      after = placed.findIndex(item => item.id === id)
    }
    placed.splice(after >= 0 ? after + 1 : drawnAt === 0 ? 0 : placed.length, 0, notice)
  }
  return placed
}

// --- Rule 5: a retry or edit in flight ---------------------------------------------------------

/**
 * While `prompt.submit` has not answered, the rewritten part of the transcript stays as it is: from
 * the target message on, the drawn items (the target with its new text, the `replaced:` items and
 * the new turn the events built) are kept, even when the snapshot still holds the rows the rewrite
 * is about to replace. Only what is before the target is rebuilt from the snapshot, so no two
 * items share an id (§4.4 rule 5, §7.3).
 */
function whileRewriting(
  state: TranscriptState,
  snapshot: SessionSnapshot,
  targetIndex: number,
  pending: NonNullable<TranscriptState['pendingAction']>
): TranscriptState {
  const drawn = state.items
  const suffix = drawn.slice(targetIndex)
  const prefixDrawn = drawn.slice(0, targetIndex)
  const target = drawn[targetIndex]
  const ordinal = target?.kind === 'user' ? target.ordinal : pending.target.ordinal

  const built = itemsFromHistory(snapshot.rows, { firstOrdinal: 0 })
  const cut = built.findIndex(item => item.kind === 'user' && item.ordinal >= ordinal)
  const prefixBuilt = cut >= 0 ? built.slice(0, cut) : built
  const users = withDrawnUserIds(prefixBuilt, prefixDrawn)
  const notices = withDrawnNoticeIds(withTurnIdsFromUsers(users.items), prefixDrawn)
  const stored = withLiveDetails(notices.items, prefixDrawn)
  const prefix = withLiveNotices(
    [...stored, ...unadmittedPrompts(prefixDrawn, users.claimed, stored)],
    notices.live,
    prefixDrawn
  )

  const rebuilt = [...prefix, ...suffix]
  const byId = new Map(drawn.map(item => [item.id, item]))
  const items = rebuilt.map(item => {
    const previous = byId.get(item.id)
    return previous !== undefined && sameJson(previous, item) ? previous : item
  })
  const openTurn = state.openTurn
  const same =
    items.length === drawn.length &&
    items.every((item, index) => item === drawn[index])
  if (same) return state
  const next: TranscriptState = { items, pendingAction: pending }
  if (openTurn !== undefined) next.openTurn = openTurn
  return next
}

// --- repaint ------------------------------------------------------------------------------------

/**
 * Rebuilds the transcript from `session.resume`'s answer (design 0005 §4.4). The stored rows are
 * authoritative (rule 1); the details only live events carried and the ids already drawn survive
 * (rules 2 and 6); a running turn keeps what arrived (rule 3), a failed one the host kept is
 * shown failed (§4.3, case 3); prompts the host has not admitted stay after the rows (rule 4); and
 * a retry or edit in flight keeps its drawn items and marks (rule 5).
 *
 * Whatever matches what is drawn comes back as the same object, so the feed sends nothing for it,
 * and the same state when nothing at all changed. The events the store buffered during the call are
 * applied after it with `replayAfter`.
 */
export function repaint(state: TranscriptState, snapshot: SessionSnapshot): TranscriptState {
  const pending = state.pendingAction
  if (pending !== undefined) {
    const targetIndex = state.items.findIndex(
      item => item.kind === 'user' && item.id === pending.targetId
    )
    if (targetIndex >= 0) return whileRewriting(state, snapshot, targetIndex, pending)
  }
  const drawn = state.items

  const users = withDrawnUserIds(itemsFromHistory(snapshot.rows, { firstOrdinal: 0 }), drawn)
  const notices = withDrawnNoticeIds(withTurnIdsFromUsers(users.items), drawn)
  const stored = withLiveDetails(notices.items, drawn)

  const inflight = withInflightTurn(stored, state, snapshot)
  const rebuilt = withLiveNotices(
    [...inflight.items, ...unadmittedPrompts(drawn, users.claimed, stored)],
    notices.live,
    drawn
  )

  // What matches what is drawn is the drawn object itself.
  const byId = new Map(drawn.map(item => [item.id, item]))
  const items = rebuilt.map(item => {
    const previous = byId.get(item.id)
    return previous !== undefined && sameJson(previous, item) ? previous : item
  })

  const same =
    items.length === drawn.length &&
    items.every((item, index) => item === drawn[index]) &&
    sameJson(inflight.openTurn, state.openTurn)
  if (same) return state
  return inflight.openTurn === undefined ? { items } : { items, openTurn: inflight.openTurn }
}

/**
 * Applies the events the store buffered during `session.resume` that the snapshot does not hold:
 * those whose `seq` is after `lastSequence`, in order, each once (rule 3). An event with no `seq`
 * cannot be placed before the snapshot, so it is applied. The caller passes only the open
 * session's events (§4.2).
 */
export function replayAfter(
  state: TranscriptState,
  events: readonly GatewayEvent[],
  lastSequence: number | undefined,
  now: number
): TranscriptState {
  let next = state
  for (const event of events) {
    const held = lastSequence !== undefined && event.seq !== undefined && event.seq <= lastSequence
    if (!held) next = applyEvent(next, event, now)
  }
  return next
}
