// Building the transcript's items from the stored rows the host projects for `session.resume` and
// `session.transcript` (design 0005 §4.1). Pure and platform-free: no React, React Native or DOM,
// so it is tested with Vitest alone (§2). Rows are read defensively, like Phase 0's: an unknown role
// or a malformed row is skipped, never fatal.

import type { TranscriptMessage } from '@xolo/hermes-client/gateway'
import { isRecord } from './guards'
import type {
  NoticeItem,
  PluginCardItem,
  ReasoningPart,
  TextPart,
  ToolPart,
  TranscriptItem,
  TurnItem,
  UserItem
} from './model'
import { reasoningTextFromDetails } from './reasoning'
import { toolKindOf } from './tool-kind'

/** Where a page of stored rows starts among the session's user messages (design 0005 §11.1). */
export interface HistoryPosition {
  /** The user ordinal of the page's first user row; 0 when it starts at the session's beginning. */
  firstOrdinal: number
}

const COMPACTED_NOTICE = 'Earlier messages were compacted.'
const RESUMED_NOTICE = 'Resumed the interrupted turn.'
const AGENTS_FINISHED_NOTICE = 'Background agent work finished.'
const PROCESS_FINISHED_NOTICE = 'Background process finished.'
const REFUSED_NOTICE = "A message was refused by the model's safety filter."

// The host counts a user row as a human message only when it is untagged, or tagged /steer
// (session_rules/turns.py, `user_originated_turn_view`); the projection tags a /skill turn
// `skill_invocation`. Every other kind is synthetic: it takes no user ordinal and does not anchor a
// turn.
const HUMAN_USER_KINDS = new Set(['skill_invocation', 'steer'])

/**
 * Whether a stored row is a human user message: it takes a user ordinal and anchors a turn.
 * Synthetic user rows (notices, plugin scaffolding) do neither (design 0005 §3.1, §11.1).
 */
export function isHumanUserRow(row: TranscriptMessage): boolean {
  if (row.role !== 'user') return false
  const displayKind = typeof row.display_kind === 'string' ? row.display_kind : undefined
  return displayKind === undefined || HUMAN_USER_KINDS.has(displayKind)
}

function stringField(record: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = record?.[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function textOf(row: TranscriptMessage): string | undefined {
  if (typeof row.text === 'string') return row.text
  if (typeof row.content === 'string') return row.content
  return undefined
}

function rowIdOf(row: TranscriptMessage): number | undefined {
  return typeof row.row_id === 'number' && Number.isInteger(row.row_id) && row.row_id >= 0
    ? row.row_id
    : undefined
}

/** The row's authoring time in epoch ms; the host stores it in Unix seconds. */
function atOf(row: TranscriptMessage): number | undefined {
  const timestamp = row.timestamp
  return typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0
    ? Math.round(timestamp * 1000)
    : undefined
}

/** `display_metadata`, which an older backend can still serve as raw JSON text. */
function displayMetadataOf(row: TranscriptMessage): Record<string, unknown> | undefined {
  const raw = row.display_metadata
  if (isRecord(raw)) return raw
  if (typeof raw !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function reasoningOf(row: TranscriptMessage): string | undefined {
  const reasoning = row.reasoning
  if (typeof reasoning === 'string' && reasoning.trim() !== '') return reasoning
  // The projection keeps every assistant detail sidecar, and some providers put it here.
  const content = row.reasoning_content
  if (typeof content === 'string' && content.trim() !== '') return content
  // A row whose only detail is the provider's envelope still has its readable reasoning.
  const details = reasoningTextFromDetails(row.reasoning_details)
  return details !== '' ? details : undefined
}

/**
 * A synthetic user row's reader-facing notice, or undefined for one that is only model-facing
 * scaffolding. Never the row's own text: the host writes that for the model, not for a transcript.
 */
function machineUserNotice(
  displayKind: string,
  metadata: Record<string, unknown> | undefined
): string | undefined {
  const displayText = stringField(metadata, 'display_text')
  switch (displayKind) {
    case 'auto_continue':
      return RESUMED_NOTICE
    case 'async_delegation_complete':
      return displayText ?? AGENTS_FINISHED_NOTICE
    case 'process_complete':
      return displayText ?? PROCESS_FINISHED_NOTICE
    case 'internal_notification':
      return displayText
    case 'content_refused': {
      const refused = metadata?.content_refused
      const notice = isRecord(refused) ? stringField(refused, 'notice') : undefined
      // Older backends keep the row without the notice; the refusal still needs saying.
      return notice ?? REFUSED_NOTICE
    }
    default:
      return undefined
  }
}

/** The first bridged call's label text; a ToolPart carries one label (§3.2). */
function firstLabelText(labels: unknown): string | undefined {
  if (!Array.isArray(labels)) return undefined
  for (const label of labels) {
    const text = isRecord(label) ? stringField(label, 'text') : undefined
    if (text !== undefined) return text
  }
  return undefined
}

function retryableOf(metadata: Record<string, unknown> | undefined): boolean | undefined {
  const surface = metadata?.error_surface
  return isRecord(surface) && typeof surface.retryable === 'boolean' ? surface.retryable : undefined
}

/** The rendered diff the host keeps beside a stored edit call (§4.1, §6.8). */
function inlineDiffOf(metadata: Record<string, unknown> | undefined): string | undefined {
  const result = metadata?.tool_result_metadata
  return isRecord(result) ? stringField(result, 'inline_diff') : undefined
}

/**
 * The items one page of stored rows holds, oldest first. `start.firstOrdinal` numbers the user
 * messages when the page does not begin at the session's start (§11.1).
 */
export function itemsFromHistory(
  rows: readonly TranscriptMessage[],
  start: HistoryPosition
): TranscriptItem[] {
  const items: TranscriptItem[] = []
  let nextUserOrdinal = start.firstOrdinal
  // The id of the last real user message; a turn is named after the message it follows (§3.3).
  let userId: string | undefined
  // How many turns have started since that message, so an automation turn gets the next number.
  let turnsAfterUser = 0
  let openTurn: TurnItem | undefined
  let textParts = 0
  let reasoningParts = 0
  let notices = 0

  const startTurn = (): TurnItem => {
    const turn: TurnItem = {
      kind: 'turn',
      id: `${userId ?? 'start'}/turn/${turnsAfterUser++}`,
      state: 'complete',
      parts: [],
      rowIds: []
    }
    items.push(turn)
    openTurn = turn
    textParts = 0
    reasoningParts = 0
    return turn
  }

  const turnFor = (row: TranscriptMessage): TurnItem => {
    const turn = openTurn ?? startTurn()
    const rowId = rowIdOf(row)
    if (rowId !== undefined && !turn.rowIds.includes(rowId)) turn.rowIds.push(rowId)
    return turn
  }

  const addNotice = (text: string, tone: NoticeItem['tone'] = 'info'): void => {
    items.push({ kind: 'notice', id: `notice:${notices++}`, tone, text })
    openTurn = undefined
  }

  for (const row of rows) {
    if (!isRecord(row)) continue

    if (row.row_kind === 'compaction') {
      addNotice(COMPACTED_NOTICE)
      continue
    }

    const displayKind = typeof row.display_kind === 'string' ? row.display_kind : undefined
    const metadata = displayMetadataOf(row)

    // A plugin card rides its row's metadata; the row's own text is the model-facing line naming it.
    if (displayKind === 'plugin_card' || isRecord(metadata?.plugin_card)) {
      const card = isRecord(metadata?.plugin_card) ? metadata.plugin_card : undefined
      const cardId = stringField(card, 'card_id')
      const pluginId = stringField(card, 'plugin_id')
      if (cardId === undefined || pluginId === undefined) continue // malformed: draw nothing
      const item: PluginCardItem = {
        kind: 'pluginCard',
        id: `card:${cardId}`,
        pluginId,
        cardId,
        // The row's own text is the model-facing line naming the card; only the card text is read.
        text: stringField(metadata, 'display_text') ?? ''
      }
      const at = atOf(row)
      if (at !== undefined) item.at = at
      items.push(item)
      openTurn = undefined
      continue
    }

    switch (row.role) {
      case 'user': {
        // Untagged, /steer and /skill rows are the human messages; every other display_kind is a
        // synthetic row that takes no user ordinal (session_rules/turns.py, `user_originated_turn_view`).
        if (!isHumanUserRow(row)) {
          const notice = displayKind === undefined ? undefined : machineUserNotice(displayKind, metadata)
          if (notice !== undefined) addNotice(notice)
          // A synthetic row still ends whatever was above it: the host's next turn is new.
          else openTurn = undefined
          continue
        }

        // A real user message: it takes the next ordinal and anchors the turns after it.
        const ordinal = nextUserOrdinal++
        const text = textOf(row)
        if (text === undefined) continue
        const rowId = rowIdOf(row)
        // §3.3 names the stored form `u:<rowId>`. A hand-built row without one (not something the
        // host projects) falls back to the ordinal, under a prefix that cannot clash with
        // `u:local:<n>`, the id a message sent from this device gets.
        const id = rowId !== undefined ? `u:${rowId}` : `u:ordinal:${ordinal}`
        const item: UserItem = { kind: 'user', id, text, ordinal }
        if (rowId !== undefined) item.rowId = rowId
        const at = atOf(row)
        if (at !== undefined) item.at = at
        items.push(item)
        userId = id
        turnsAfterUser = 0
        openTurn = undefined
        continue
      }

      case 'assistant': {
        if (displayKind === 'failed_turn') {
          const turn = turnFor(row)
          turn.state = 'failed'
          const retryable = retryableOf(metadata)
          turn.error = retryable === undefined
            ? { message: textOf(row) ?? '' }
            : { message: textOf(row) ?? '', retryable }
          continue
        }

        const reasoning = reasoningOf(row)
        const text = textOf(row)
        const hasText = text !== undefined && text.trim() !== ''
        // An assistant row the projection kept only for a sidecar still has something to draw.
        if (reasoning === undefined && !hasText) continue

        const turn = turnFor(row)
        const at = atOf(row)
        if (at !== undefined) turn.at = at
        if (reasoning !== undefined) {
          const part: ReasoningPart = {
            kind: 'reasoning',
            id: `${turn.id}/reasoning/${reasoningParts++}`,
            text: reasoning,
            streaming: false
          }
          turn.parts.push(part)
        }
        if (hasText) {
          const segment = textParts++
          const part: TextPart = {
            kind: 'text',
            id: `${turn.id}/text/${segment}`,
            segment,
            text,
            streaming: false
          }
          turn.parts.push(part)
        }
        continue
      }

      case 'tool': {
        // A stored tool row without its call id has no stable part id.
        const toolCallId =
          typeof row.tool_call_id === 'string' && row.tool_call_id !== '' ? row.tool_call_id : undefined
        if (toolCallId === undefined) continue

        const name = typeof row.name === 'string' && row.name !== '' ? row.name : 'tool'
        const turn = turnFor(row)
        const part: ToolPart = {
          kind: 'tool',
          id: `tool:${toolCallId}`,
          name,
          toolKind: toolKindOf(name),
          state: 'done'
        }
        if (typeof row.context === 'string' && row.context !== '') part.context = row.context
        if (isRecord(row.args)) part.args = row.args
        const label = firstLabelText(row.labels)
        if (label !== undefined) part.label = label
        // A stored edit's diff is the one result the projection keeps beside the call (§4.1).
        const diff = inlineDiffOf(metadata)
        if (diff !== undefined) part.diff = diff
        turn.parts.push(part)
        continue
      }

      default:
        // A system row (other than a compaction handoff) or a role this build does not know.
        continue
    }
  }

  return items
}
