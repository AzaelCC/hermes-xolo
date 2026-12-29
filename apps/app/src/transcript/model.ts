// The transcript's item model (design 0005 §3). Every field is plain JSON: the items cross into the
// DOM component that draws them (§5.1). Designs 0006 and 0007 extend these unions; the builders and
// the renderers then have to handle the new variants (§3.4).

export type TranscriptItem = UserItem | TurnItem | PluginCardItem | NoticeItem

export interface UserItem {
  kind: 'user'
  id: ItemId
  text: string
  /** The host's durable row id: retry and edit target it (§7.2). */
  rowId?: number
  /** Its place among the session's user messages, from 0. */
  ordinal: number
  /** Epoch ms, when the host reports it. */
  at?: number
  /** A prompt the host has not admitted, or refused. */
  status?: 'sending' | 'failed'
  /** An edit or retry is replacing it (§7.3). */
  replacing?: boolean
}

export interface TurnItem {
  kind: 'turn'
  id: ItemId
  /** `message.start`'s turn_id. */
  turnId?: string
  state: 'running' | 'complete' | 'failed' | 'interrupted'
  /** In the order the host sent them (R33). */
  parts: TurnPart[]
  startedAt?: number
  endedAt?: number
  /** When the host stored its last reply row, epoch ms: the time of a turn not seen running. */
  at?: number
  /** The latest status.update while running, until a newer step or part (design 0005 §6.11). */
  status?: { kind: string; text: string }
  /** Set when state is 'failed' (R35). */
  error?: TurnError
  /** The host rows this turn was read from. */
  rowIds: number[]
  replacing?: boolean
}

export interface TurnError {
  /** The host's text, shown as is. */
  message: string
  /** `error_surface.retryable`. */
  retryable?: boolean
}

export interface PluginCardItem {
  kind: 'pluginCard'
  id: ItemId
  pluginId: string
  cardId: string
  text: string
  at?: number
}

export interface NoticeItem {
  kind: 'notice'
  id: ItemId
  tone: 'info' | 'warning'
  /** E.g. "Earlier messages were compacted." or "Xolo could not refresh this session." */
  text: string
}

export type ItemId = string

export type TurnPart = TextPart | ReasoningPart | ToolPart

export interface TextPart {
  kind: 'text'
  id: string
  /** `message.delta`'s segment; interim text seals one (R33). */
  segment: number
  /** Markdown source. */
  text: string
  streaming: boolean
}

export interface ReasoningPart {
  kind: 'reasoning'
  id: string
  text: string
  streaming: boolean
  startedAt?: number
  endedAt?: number
}

export interface ToolPart {
  kind: 'tool'
  /** `tool.start`'s tool_id; a stored row's tool_call_id. */
  id: string
  name: string
  /** The kind of tool (§6.8). */
  toolKind: ToolKind
  /** The host's ToolLabel text, for bridged calls. */
  label?: string
  /** The host's one-line preview of the arguments. */
  context?: string
  /** `tool.complete`'s summary. */
  summary?: string
  args?: Record<string, unknown>
  argsText?: string
  /** `result_text`, when the host sent it (§6.8). */
  output?: string
  /** `inline_diff`. */
  diff?: string
  /** `image_path`, loaded through the host (§8). */
  imagePath?: string
  progress?: { message?: string; percent?: number }
  state: 'running' | 'done' | 'failed'
  startedAt?: number
  durationS?: number
  /** Delegated work started by this call (R31). */
  tasks?: DelegatedTask[]
}

export interface DelegatedTask {
  /** subagent_id, else `${task_index}/${task_count}`. */
  key: string
  goal: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'interrupted'
  summary?: string
  /** The latest tool_preview or text while it runs. */
  now?: string
  /** When this device first saw it running: the time a running task shows. */
  startedAt?: number
  durationS?: number
}

export type ToolKind = 'read' | 'search' | 'edit' | 'write' | 'run' | 'web' | 'delegate' | 'other'

/** The state the transcript builders produce: the items, plus what live events need to place more. */
export interface TranscriptState {
  items: readonly TranscriptItem[]
  /** The turn live events are still building; absent when none is open (design 0005 §4.2). */
  openTurn?: OpenTurn
  /** A retry or edit waiting for `prompt.submit` to answer (design 0005 §7.3). */
  pendingAction?: PendingRewrite
}

/**
 * The bookkeeping a running turn needs (design 0005 §4.2, §4.3). It names the turn's item rather
 * than holding it, so an event that touches one part still shares every other item.
 */
export interface OpenTurn {
  /** The turn item's id in `items` (§3.3). */
  id: ItemId
  /** `message.start`'s turn_id: a repeated start with it changes nothing. */
  turnId?: string
  /** The host's segment the last delta or interim named; a delta below it is out of order. */
  segment?: number
  /** An interim sealed the segment: the next text starts a new part (R33). */
  sealed?: boolean
  /** How many text parts the turn has had, for the next one's id. */
  textParts: number
  /** How many reasoning parts the turn has had, for the next one's id. */
  reasoningParts: number
  /**
   * A repaint added the text the host streamed before its snapshot to the last text part, and the
   * snapshot does not say which segments it spans (§4.4). The next delta names its segment and its
   * offset into it, which places the boundary; an interim ends the guess.
   */
  guessed?: boolean
}

/** A retry or edit waiting for the host's answer (design 0005 §7.3, actions.ts). */
export interface PendingRewrite {
  kind: 'retry' | 'edit'
  /** The target user item's id; it keeps its id while the rewrite is in flight. */
  targetId: ItemId
  /** The target exactly as drawn before the rewrite, for a failed submit to restore. */
  target: UserItem
  /** The items after the target before the rewrite, for a failed submit to restore. */
  after: readonly TranscriptItem[]
  /** The open turn before the rewrite, if any, for a failed submit to restore. */
  openTurn?: OpenTurn
}

/** The default of an exhaustive switch over a transcript union (§3.4). */
export function assertNever(value: never): never {
  throw new Error(`Unhandled transcript variant: ${String(value)}`)
}
