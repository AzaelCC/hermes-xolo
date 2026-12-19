// Retry and edit (design 0005 §7.2, §7.3): the pure request parameters and the three transitions
// while `prompt.submit` answers. Pure and platform-free, like the rest of the folder.
import { isRecord } from './guards'
import type {
  ItemId,
  PendingRewrite,
  TranscriptItem,
  TranscriptState,
  TurnItem,
  UserItem
} from './model'

/** Design 0005 §5.2: what a transcript action reports to the DOM. */
export type ActionResult =
  | { ok: true }
  | { ok: false; message: string }
  | { ok: false; confirmTurns: number }

/** The truncation fields of `prompt.submit` (§7.2). */
export interface TruncateParams {
  truncate_before_row_id?: number
  truncate_before_user_ordinal?: number
  confirm_truncate: true
  confirm_empty_truncate?: true
  confirm_deep_truncate?: true
  rebind_survivor_row_ids: number[]
}

export interface TruncateOptions {
  /** The user already confirmed replacing the later turns a deep refusal warned about. */
  confirmed?: boolean
}

/** Every durable row id the transcript holds, once each and in item order. */
export function drawnRowIds(items: readonly TranscriptItem[]): number[] {
  const ids = new Set<number>()
  for (const item of items) {
    if (item.kind === 'user' && item.rowId !== undefined) ids.add(item.rowId)
    else if (item.kind === 'turn') for (const rowId of item.rowIds) ids.add(rowId)
  }
  return [...ids]
}

/** How many of the session's user messages follow `target` in the transcript. */
export function turnsAfter(items: readonly TranscriptItem[], target: UserItem): number {
  let after = false
  let count = 0
  for (const item of items) {
    if (!after) {
      if (item === target || (item.kind === 'user' && item.id === target.id)) after = true
      continue
    }
    if (item.kind === 'user' && item.status !== 'failed') count++
  }
  return count
}

/**
 * The `prompt.submit` parameters for retrying or editing `user` (§7.2). A row id is the durable
 * address and is preferred; the ordinal is the fallback. `confirm_empty_truncate` follows Hermes
 * Desktop: always with a row id (the host ignores it unless the cut really is to empty), else only
 * for ordinal 0. `confirm_deep_truncate` is sent when a later user message goes, or once the user
 * confirmed after the host's deep-truncation refusal.
 */
export function truncateParams(
  items: readonly TranscriptItem[],
  user: UserItem,
  options: TruncateOptions = {}
): TruncateParams {
  const later = turnsAfter(items, user)
  const params: TruncateParams = {
    confirm_truncate: true,
    rebind_survivor_row_ids: drawnRowIds(items)
  }
  if (user.rowId !== undefined) params.truncate_before_row_id = user.rowId
  else params.truncate_before_user_ordinal = user.ordinal
  if (user.rowId !== undefined || user.ordinal === 0) params.confirm_empty_truncate = true
  if (later > 0 || options.confirmed === true) params.confirm_deep_truncate = true
  return params
}

/** A turn under another id; its parts named after the turn follow (§3.3). */
export function renameTurn(turn: TurnItem, id: ItemId): TurnItem {
  const prefix = `${turn.id}/`
  return {
    ...turn,
    id,
    parts: turn.parts.map(part =>
      part.id.startsWith(prefix) ? { ...part, id: `${id}/${part.id.slice(prefix.length)}` } : part
    )
  }
}

/** An item after a retry or edit's target, with its id given up so the new turn can take it. */
function replacedCopy(item: TranscriptItem): TranscriptItem {
  const id = `replaced:${item.id}`
  if (item.kind === 'user') return { ...item, id, replacing: true }
  if (item.kind === 'turn') return { ...renameTurn(item, id), replacing: true }
  return { ...item, id }
}

export interface RewriteStart {
  kind: 'retry' | 'edit'
  targetId: ItemId
  /** The new text of the message; the retry keeps the target's own. */
  text?: string
}

/**
 * Begins a retry or edit (§7.3): the target keeps its id, takes the new text and shows as sending,
 * and every item after it is marked `replacing` and re-keyed `replaced:<id>`, so the new turn's
 * events can take the target's turn id before `prompt.submit` answers.
 */
export function beginRewrite(state: TranscriptState, start: RewriteStart): TranscriptState {
  if (state.pendingAction !== undefined) return state
  const index = state.items.findIndex(item => item.kind === 'user' && item.id === start.targetId)
  const target = state.items[index]
  if (index < 0 || target === undefined || target.kind !== 'user') return state
  const pending: PendingRewrite = {
    kind: start.kind,
    targetId: target.id,
    target,
    after: state.items.slice(index + 1)
  }
  if (state.openTurn !== undefined) pending.openTurn = state.openTurn
  const items: TranscriptItem[] = [
    ...state.items.slice(0, index),
    { ...target, text: start.text ?? target.text, status: 'sending' },
    ...state.items.slice(index + 1).map(replacedCopy)
  ]
  return { items, pendingAction: pending }
}

/** Whether an item is one a retry or edit replaced (§7.3). */
export function isReplacedItem(item: TranscriptItem): boolean {
  return (
    item.id.startsWith('replaced:') ||
    ((item.kind === 'user' || item.kind === 'turn') && item.replacing === true)
  )
}

/** Reads `survivor_row_id_map` from a `prompt.submit` answer, defensively. */
function survivorMapOf(answer: unknown): ReadonlyMap<number, number | null> {
  const map = new Map<number, number | null>()
  if (!isRecord(answer)) return map
  const raw = answer.survivor_row_id_map
  if (!isRecord(raw)) return map
  for (const [key, value] of Object.entries(raw)) {
    const oldId = Number(key)
    if (!Number.isInteger(oldId)) continue
    if (value === null) map.set(oldId, null)
    else if (typeof value === 'number' && Number.isInteger(value)) map.set(oldId, value)
  }
  return map
}

/** The target's new durable row id from a `prompt.submit` answer, when the host sent one. */
function userRowIdOf(answer: unknown): number | undefined {
  if (!isRecord(answer)) return undefined
  const rowId = answer.user_row_id
  return typeof rowId === 'number' && Number.isInteger(rowId) ? rowId : undefined
}

/** Rebind an item's durable row ids through the host's map (§7.3). */
function rebindItem(item: TranscriptItem, map: ReadonlyMap<number, number | null>): TranscriptItem {
  if (item.kind === 'user') {
    if (item.rowId === undefined || !map.has(item.rowId)) return item
    const next = { ...item }
    const rowId = map.get(item.rowId)
    if (rowId === null || rowId === undefined) delete next.rowId
    else next.rowId = rowId
    return next
  }
  if (item.kind === 'turn') {
    let changed = false
    const rowIds: number[] = []
    for (const oldId of item.rowIds) {
      if (!map.has(oldId)) {
        rowIds.push(oldId)
        continue
      }
      const rowId = map.get(oldId)
      if (rowId === null || rowId === undefined) changed = true
      else {
        if (rowId !== oldId) changed = true
        rowIds.push(rowId)
      }
    }
    return changed ? { ...item, rowIds } : item
  }
  return item
}

function withoutStatus(item: UserItem): UserItem {
  if (item.status === undefined) return item
  const next = { ...item }
  delete next.status
  return next
}

/**
 * The answer to `prompt.submit` (§7.3): the replaced items go, the target stops showing as sending
 * and takes its new row id from `user_row_id`, and `survivor_row_id_map` rebinds every remaining
 * item's row ids; a `null` entry drops that row id. Item ids do not change, and any new turn's
 * items that arrived meanwhile stay.
 */
export function answeredRewrite(state: TranscriptState, answer: unknown): TranscriptState {
  const pending = state.pendingAction
  if (pending === undefined) return state
  const map = survivorMapOf(answer)
  const userRowId = userRowIdOf(answer)
  const items: TranscriptItem[] = []
  for (const item of state.items) {
    if (isReplacedItem(item)) continue
    const rebound = rebindItem(item, map)
    if (item.kind === 'user' && item.id === pending.targetId) {
      const settled = rebound.kind === 'user' ? withoutStatus(rebound) : withoutStatus(item)
      items.push(userRowId === undefined ? settled : { ...settled, rowId: userRowId })
    } else {
      items.push(rebound)
    }
  }
  const open = state.openTurn
  const next: TranscriptState = { items }
  if (open !== undefined && items.some(item => item.id === open.id)) next.openTurn = open
  return next
}

/**
 * A failed `prompt.submit` (§7.3): everything returns as it was before the rewrite, with its original
 * ids, row ids, text and status, and no `replacing` mark.
 */
export function failedRewrite(state: TranscriptState): TranscriptState {
  const pending = state.pendingAction
  if (pending === undefined) return state
  const index = state.items.findIndex(item => item.id === pending.targetId)
  const prefix = index >= 0 ? state.items.slice(0, index) : state.items
  // Notices and local prompts appended while the submit was in flight stay: they are not
  // part of the rewrite's new turn, which the refusal discards.
  const appended = (index >= 0 ? state.items.slice(index + 1) : []).filter(
    item => !isReplacedItem(item) && item.kind !== 'turn'
  )
  const next: TranscriptState = {
    items: [...prefix, pending.target, ...pending.after, ...appended]
  }
  if (pending.openTurn !== undefined) next.openTurn = pending.openTurn
  return next
}
