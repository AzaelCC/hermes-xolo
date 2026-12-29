// Building the transcript's items from the gateway's live events (design 0005 §4.2, §4.3). Pure and
// platform-free, like the rest of the folder: no React, React Native or DOM. The store applies only
// the events of the session it shows (§4.2, last paragraph); this file applies every event it is
// handed to the open turn. `now` comes from the caller: nothing here reads a clock.
//
// Each function returns the state it was given when an event changes nothing, and otherwise shares
// every item it did not touch, so the feed (§5.1) sends only what changed. Payloads are read
// defensively, as Phase 0 read them: the shapes are the vendored contract's (gateway-events), and a
// field an older host omits is skipped, never fatal.

import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import { isRecord } from './guards'
import type {
  DelegatedTask,
  ItemId,
  NoticeItem,
  OpenTurn,
  PluginCardItem,
  ReasoningPart,
  TextPart,
  ToolPart,
  TranscriptItem,
  TranscriptState,
  TurnError,
  TurnItem,
  TurnPart
} from './model'
import { toolKindOf } from './tool-kind'

/** A payload's fields, or an empty record when it is not an object. */
function fieldsOf(payload: unknown): Record<string, unknown> {
  return isRecord(payload) ? payload : {}
}

/** A non-empty string field, else undefined. */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** A finite number, else undefined. */
function finiteOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A finite number at or above zero, else undefined. */
function countOf(value: unknown): number | undefined {
  const number = finiteOf(value)
  return number !== undefined && number >= 0 ? number : undefined
}

/** Plain-JSON equality, for the payload fields the model keeps as objects. */
function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (!isRecord(left) || !isRecord(right)) return false
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && sameValue(left[key], right[key]))
  )
}

/** The turn an event applies to, with its bookkeeping, or undefined when no turn is open. */
interface LiveTurn {
  item: TurnItem
  open: OpenTurn
}

function liveTurn(state: TranscriptState): LiveTurn | undefined {
  const open = state.openTurn
  if (open === undefined) return undefined
  for (const item of state.items) {
    if (item.kind === 'turn' && item.id === open.id) return { item, open }
  }
  return undefined
}

/** The state with `previous` swapped for `turn`, which is the live turn's item. */
function withTurn(
  state: TranscriptState,
  previous: TurnItem,
  turn: TurnItem,
  open: OpenTurn
): TranscriptState {
  const items = state.items.map(item => (item === previous ? turn : item))
  return { ...state, items, openTurn: open }
}

/** The id a turn gets from its place in the items: after the user message it follows (§3.3). */
export function nextTurnId(items: readonly TranscriptItem[]): ItemId {
  let userId: ItemId | undefined
  let turns = 0
  for (const item of items) {
    // A replaced item gave its id up (§7.3), so the new turn can take it.
    if (item.id.startsWith('replaced:')) continue
    if (item.kind === 'user') {
      userId = item.id
      turns = 0
      continue
    }
    if (item.kind === 'turn') turns++
  }
  return `${userId ?? 'start'}/turn/${turns}`
}

/** The number after the highest `notice:<n>` among the items: notices keep their ids (§3.3). */
export function nextNoticeNumber(items: readonly TranscriptItem[]): number {
  let next = 0
  for (const item of items) {
    if (item.kind !== 'notice') continue
    const match = /^notice:(\d+)$/.exec(item.id)
    if (match !== null) next = Math.max(next, Number(match[1]) + 1)
  }
  return next
}

/** The next notice id, kept across repaints as in Phase 0 (§3.3). */
function nextNoticeId(items: readonly TranscriptItem[]): string {
  return `notice:${nextNoticeNumber(items)}`
}

/**
 * The state with a notice the store adds itself, after the items: a refresh that failed, a prompt
 * Phase 0 declines (design 0002 §7.7). Not every such notice is an event: a declined prompt and a
 * failed reload are the store's to report (docs/ARCHITECTURE.md).
 */
export function addNotice(
  state: TranscriptState,
  tone: NoticeItem['tone'],
  text: string
): TranscriptState {
  const item: NoticeItem = { kind: 'notice', id: nextNoticeId(state.items), tone, text }
  return { ...state, items: [...state.items, item] }
}

/** The state without its notices that say `text`: a refresh's failure notice ends at the next success. */
export function dropNotice(state: TranscriptState, text: string): TranscriptState {
  const items = state.items.filter(item => item.kind !== 'notice' || item.text !== text)
  return items.length === state.items.length ? state : { ...state, items }
}

/** Seals every text part still streaming: a tool row, an interim or the turn's end closes it. */
function sealedText(parts: TurnPart[]): TurnPart[] {
  let changed = false
  const next = parts.map((part): TurnPart => {
    if (part.kind !== 'text' || !part.streaming) return part
    changed = true
    return { ...part, streaming: false }
  })
  return changed ? next : parts
}

/** Closes every reasoning part still streaming: the reply text or a tool row ended the thinking. */
function sealedReasoning(parts: TurnPart[], now: number): TurnPart[] {
  let changed = false
  const next = parts.map((part): TurnPart => {
    if (part.kind !== 'reasoning' || !part.streaming) return part
    changed = true
    return { ...part, streaming: false, endedAt: now }
  })
  return changed ? next : parts
}

/** Closes the parts a completed turn leaves open (§4.2). */
function settledParts(parts: TurnPart[], now: number): TurnPart[] {
  let changed = false
  const next = parts.map((part): TurnPart => {
    if (part.kind === 'text') {
      if (!part.streaming) return part
      changed = true
      return { ...part, streaming: false }
    }
    if (part.kind === 'reasoning') {
      if (!part.streaming) return part
      changed = true
      return { ...part, streaming: false, endedAt: now }
    }
    // A missed tool.complete is settled by the snapshot's stored row (§4.4) or here.
    if (part.state !== 'running') return part
    changed = true
    return { ...part, state: 'done' }
  })
  return changed ? next : parts
}

/** How many UTF-16 code units of the host's `segment` the turn already holds, across its parts. */
function segmentLength(turn: TurnItem, segment: number): number {
  let length = 0
  for (const part of turn.parts) {
    if (part.kind === 'text' && part.segment === segment) length += part.text.length
  }
  return length
}

/** A tool part with its place in the turn's parts. */
interface PartAt {
  index: number
  part: ToolPart
}

/**
 * The turn with a new step, or with thinking or writing that begins to arrive: the host's status is
 * older than that, and the activity bar gives way to it (design 0005 §6.11).
 */
function withNewerParts(turn: TurnItem, parts: TurnPart[]): TurnItem {
  const next: TurnItem = { ...turn, parts }
  delete next.status
  return next
}

/** The turn's tool part for `toolId`. */
function findTool(turn: TurnItem, toolId: string): PartAt | undefined {
  for (let index = 0; index < turn.parts.length; index++) {
    const part = turn.parts[index]
    if (part?.kind === 'tool' && part.id === `tool:${toolId}`) return { index, part }
  }
  return undefined
}

function replacePart(turn: TurnItem, index: number, part: TurnPart): TurnItem {
  return { ...turn, parts: [...turn.parts.slice(0, index), part, ...turn.parts.slice(index + 1)] }
}

/**
 * `message.start`: opens a turn, or does nothing for one already seen. A turn a lost
 * `message.complete` left open is closed first.
 */
function onMessageStart(state: TranscriptState, payload: unknown, now: number): TranscriptState {
  const fields = fieldsOf(payload)
  const turnId = textOf(fields.turn_id)
  // A replayed start of a turn already drawn changes nothing (a turn_id names one turn for good).
  const drawn =
    turnId !== undefined && state.items.some(item => item.kind === 'turn' && item.turnId === turnId)
  if (drawn) return state

  let items = state.items
  const live = liveTurn(state)
  if (live !== undefined) {
    items = state.items.map(item =>
      item === live.item
        ? { ...live.item, parts: settledParts(live.item.parts, now), state: 'complete', endedAt: now }
        : item
    )
  }

  const turn: TurnItem = {
    kind: 'turn',
    id: nextTurnId(items),
    state: 'running',
    parts: [],
    rowIds: [],
    startedAt: now
  }
  const open: OpenTurn = { id: turn.id, textParts: 0, reasoningParts: 0 }
  if (turnId !== undefined) {
    turn.turnId = turnId
    open.turnId = turnId
  }
  return { ...state, items: [...items, turn], openTurn: open }
}

/**
 * Places the boundary a repaint left open (§4.4): the text it added to the last text part is the
 * host's whole accumulation, not one segment's. `offset` units at its end belong to the delta's
 * `segment`; what lies before them is the segments before it, which stay a part of their own. A
 * delta of segment 0 has nothing before it, and one with no offset says nothing: the part is only
 * relabelled.
 */
function withSegmentBoundary(
  turn: TurnItem,
  segment: number,
  offset: number | undefined,
  id: string
): { turn: TurnItem; split: boolean } {
  const last = turn.parts[turn.parts.length - 1]
  if (last?.kind !== 'text') return { turn, split: false }
  const boundary = offset === undefined || segment === 0 ? 0 : last.text.length - offset
  if (boundary <= 0) {
    return last.segment === segment
      ? { turn, split: false }
      : { turn: { ...turn, parts: [...turn.parts.slice(0, -1), { ...last, segment }] }, split: false }
  }
  const head: TextPart = { ...last, segment: segment - 1, text: last.text.slice(0, boundary), streaming: false }
  const tail: TextPart = { kind: 'text', id, segment, text: last.text.slice(boundary), streaming: true }
  return { turn: { ...turn, parts: [...turn.parts.slice(0, -1), head, tail] }, split: true }
}

/**
 * `message.delta`: appends to the text part for its segment, dropping what `offset` says the turn
 * already holds. A segment after a tool row or an interim starts a new part (R33).
 */
function onMessageDelta(
  state: TranscriptState,
  payload: unknown,
  now: number
): TranscriptState {
  const fields = fieldsOf(payload)
  const chunk = textOf(fields.text)
  // An empty chunk is the host's segment boundary; the text it closes was already streamed.
  if (chunk === undefined) return state

  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: drawn, open } = live

  const turnId = textOf(fields.turn_id)
  if (turnId !== undefined && open.turnId !== undefined && turnId !== open.turnId) return state

  const current = open.segment ?? 0
  const segment = countOf(fields.segment) ?? current
  if (segment < current) return state // a chunk of a segment already sealed and passed

  const placed = open.guessed === true
    ? withSegmentBoundary(drawn, segment, countOf(fields.offset), `${drawn.id}/text/${open.textParts}`)
    : undefined
  const turn = placed?.turn ?? drawn

  const held = segmentLength(turn, segment)
  const offset = countOf(fields.offset) ?? held
  const appended = offset < held ? chunk.slice(held - offset) : chunk
  if (appended === '') return state // sent again: the turn already holds it

  const last = turn.parts[turn.parts.length - 1]
  let parts: TurnPart[]
  let began = false
  let textParts = open.textParts + (placed?.split === true ? 1 : 0)
  if (open.sealed !== true && last?.kind === 'text' && last.segment === segment) {
    parts = [...turn.parts.slice(0, -1), { ...last, text: last.text + appended, streaming: true }]
  } else {
    const part: TextPart = {
      kind: 'text',
      id: `${turn.id}/text/${textParts++}`,
      segment,
      text: appended,
      streaming: true
    }
    parts = [...sealedReasoning(sealedText(turn.parts), now), part]
    began = true
  }

  const next: OpenTurn = { ...open, segment, textParts, sealed: false }
  delete next.guessed
  return withTurn(state, drawn, began ? withNewerParts(turn, parts) : { ...turn, parts }, next)
}

/** `message.interim`: seals the segment, so the next text starts a new part (R33). */
function onMessageInterim(state: TranscriptState, payload: unknown): TranscriptState {
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn, open } = live
  const fields = fieldsOf(payload)
  const segment = countOf(fields.segment) ?? open.segment

  const parts = sealedText(turn.parts)
  if (parts === turn.parts && open.sealed === true && open.segment === segment) return state
  // The seal ends the segment a repaint guessed at (§4.4).
  const next: OpenTurn = { ...open, segment, sealed: true }
  delete next.guessed
  return withTurn(state, turn, parts === turn.parts ? turn : { ...turn, parts }, next)
}

/** `reasoning.delta` and `thinking.delta`: appends to the open reasoning part, or starts one. */
function onReasoningDelta(
  state: TranscriptState,
  payload: unknown,
  now: number
): TranscriptState {
  const chunk = textOf(fieldsOf(payload).text)
  if (chunk === undefined) return state
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn, open } = live

  const last = turn.parts[turn.parts.length - 1]
  let parts: TurnPart[]
  let began = false
  let reasoningParts = open.reasoningParts
  if (last?.kind === 'reasoning' && last.streaming) {
    parts = [...turn.parts.slice(0, -1), { ...last, text: last.text + chunk }]
  } else {
    // It sits before the turn's next text: the part is appended where the text has not started.
    const part: ReasoningPart = {
      kind: 'reasoning',
      id: `${turn.id}/reasoning/${reasoningParts++}`,
      text: chunk,
      streaming: true,
      startedAt: now
    }
    parts = [...turn.parts, part]
    began = true
  }

  const next = began ? withNewerParts(turn, parts) : { ...turn, parts }
  return withTurn(state, turn, next, { ...open, reasoningParts })
}

/** `reasoning.available`: the turn's reasoning, when no delta streamed it (R32). */
function onReasoningAvailable(state: TranscriptState, payload: unknown): TranscriptState {
  const body = textOf(fieldsOf(payload).text)
  if (body === undefined) return state
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn, open } = live
  if (turn.parts.some(part => part.kind === 'reasoning')) return state

  const part: ReasoningPart = {
    kind: 'reasoning',
    id: `${turn.id}/reasoning/${open.reasoningParts}`,
    text: body,
    streaming: false
  }
  return withTurn(
    state,
    turn,
    { ...turn, parts: [...turn.parts, part] },
    { ...open, reasoningParts: open.reasoningParts + 1 }
  )
}

/** `tool.start`: adds the call at the end of the turn; the same tool_id again updates it. */
function onToolStart(state: TranscriptState, payload: unknown, now: number): TranscriptState {
  const fields = fieldsOf(payload)
  const toolId = textOf(fields.tool_id)
  if (toolId === undefined) return state
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn } = live

  const name = textOf(fields.name)
  const context = textOf(fields.context)
  const args = isRecord(fields.args) ? fields.args : undefined
  const argsText = textOf(fields.args_text)
  const label = firstLabelText(fields.labels)

  const at = findTool(turn, toolId)
  if (at !== undefined) {
    let next = at.part
    if (name !== undefined && name !== next.name) next = { ...next, name }
    if (context !== undefined && context !== next.context) next = { ...next, context }
    if (args !== undefined && !sameValue(args, next.args)) next = { ...next, args }
    if (argsText !== undefined && argsText !== next.argsText) next = { ...next, argsText }
    if (label !== undefined && label !== next.label) next = { ...next, label }
    return next === at.part
      ? state
      : withTurn(state, turn, replacePart(turn, at.index, next), live.open)
  }

  const toolName = name ?? 'tool'
  const part: ToolPart = {
    kind: 'tool',
    id: `tool:${toolId}`,
    name: toolName,
    toolKind: toolKindOf(toolName),
    state: 'running',
    startedAt: now
  }
  if (context !== undefined) part.context = context
  if (args !== undefined) part.args = args
  if (argsText !== undefined) part.argsText = argsText
  if (label !== undefined) part.label = label
  // A row ends the reply text and the thinking above it; the host may keep the same segment.
  const parts = [...sealedReasoning(sealedText(turn.parts), now), part]
  return withTurn(state, turn, withNewerParts(turn, parts), live.open)
}

/** The first bridged call's label text; a ToolPart carries one label (§3.2). */
function firstLabelText(labels: unknown): string | undefined {
  if (!Array.isArray(labels)) return undefined
  for (const label of labels) {
    const text = isRecord(label) ? textOf(label.text) : undefined
    if (text !== undefined) return text
  }
  return undefined
}

/** `tool.progress`: sets the running call's progress. */
function onToolProgress(state: TranscriptState, payload: unknown): TranscriptState {
  const fields = fieldsOf(payload)
  const toolId = textOf(fields.tool_id)
  if (toolId === undefined) return state
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn } = live
  const at = findTool(turn, toolId)
  if (at === undefined) return state

  const message = textOf(fields.message)
  const percent = countOf(fields.percent) ?? percentOf(fields.progress, fields.total)
  if (message === undefined && percent === undefined) return state

  const previous = at.part.progress
  if (previous !== undefined && previous.message === message && previous.percent === percent) {
    return state
  }
  const progress: { message?: string; percent?: number } = {}
  if (message !== undefined) progress.message = message
  if (percent !== undefined) progress.percent = percent
  return withTurn(state, turn, replacePart(turn, at.index, { ...at.part, progress }), live.open)
}

/** An MCP progress pair as a percentage, when the host sent no `percent`. */
function percentOf(progress: unknown, total: unknown): number | undefined {
  const done = finiteOf(progress)
  const size = finiteOf(total)
  if (done === undefined || size === undefined || size <= 0) return undefined
  return Math.min(100, Math.max(0, Math.round((done / size) * 100)))
}

/**
 * `tool.complete`: settles the call. It failed when the payload carries a non-empty `error`, as
 * Hermes Desktop reads it (`lib/chat-messages/tool-parts.ts`), else it is done (§4.2).
 */
function onToolComplete(
  state: TranscriptState,
  payload: unknown,
  now: number
): TranscriptState {
  const fields = fieldsOf(payload)
  const toolId = textOf(fields.tool_id)
  if (toolId === undefined) return state
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn } = live

  const error = textOf(fields.error)
  const outcome: ToolPart['state'] = error !== undefined ? 'failed' : 'done'
  const name = textOf(fields.name)
  const summary = textOf(fields.summary)
  const output = textOf(fields.result_text)
  const diff = textOf(fields.inline_diff)
  const imagePath = textOf(fields.image_path)
  const durationS = finiteOf(fields.duration_s)
  const args = isRecord(fields.args) ? fields.args : undefined
  const label = firstLabelText(fields.labels)

  const at = findTool(turn, toolId)
  if (at === undefined) {
    // A completion can be the first frame of a call this client saw start (a reconnect, §4.4).
    const toolName = name ?? 'tool'
    const part: ToolPart = {
      kind: 'tool',
      id: `tool:${toolId}`,
      name: toolName,
      toolKind: toolKindOf(toolName),
      state: outcome
    }
    if (summary !== undefined) part.summary = summary
    if (output !== undefined) part.output = output
    if (diff !== undefined) part.diff = diff
    if (imagePath !== undefined) part.imagePath = imagePath
    if (durationS !== undefined) part.durationS = durationS
    if (args !== undefined) part.args = args
    if (label !== undefined) part.label = label
    const parts = [...sealedReasoning(sealedText(turn.parts), now), part]
    return withTurn(state, turn, withNewerParts(turn, parts), live.open)
  }

  let next = at.part
  if (name !== undefined && name !== next.name) next = { ...next, name }
  if (summary !== undefined && summary !== next.summary) next = { ...next, summary }
  if (output !== undefined && output !== next.output) next = { ...next, output }
  if (diff !== undefined && diff !== next.diff) next = { ...next, diff }
  if (imagePath !== undefined && imagePath !== next.imagePath) next = { ...next, imagePath }
  if (durationS !== undefined && durationS !== next.durationS) next = { ...next, durationS }
  if (args !== undefined && !sameValue(args, next.args)) next = { ...next, args }
  if (label !== undefined && label !== next.label) next = { ...next, label }
  if (next.state !== outcome) next = { ...next, state: outcome }
  return next === at.part
    ? state
    : withTurn(state, turn, replacePart(turn, at.index, next), live.open)
}

/**
 * `subagent.*`: updates the delegated task with the frame's key on the turn's running delegation
 * call, else on its latest running one (R31).
 */
function onSubagent(
  state: TranscriptState,
  payload: unknown,
  terminal: boolean,
  now: number
): TranscriptState {
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn } = live
  const at = delegationAt(turn)
  if (at === undefined) return state

  const fields = fieldsOf(payload)
  const taskIndex = countOf(fields.task_index) ?? 0
  const taskCount = countOf(fields.task_count) ?? 1
  const key = textOf(fields.subagent_id) ?? `${taskIndex}/${taskCount}`
  const goal = textOf(fields.goal)
  // A child's completion carries its answer as `text` when it has no summary of its own.
  const summary = textOf(fields.summary) ?? (terminal ? textOf(fields.text) : undefined)
  const doing = textOf(fields.tool_preview) ?? textOf(fields.text)
  const durationS = finiteOf(fields.duration_seconds)

  const part = at.part
  const tasks = part.tasks ?? []
  const previous = tasks.find(task => task.key === key)
  // A completion with no status still finished the task; a progress frame keeps what was known.
  const status =
    delegatedStatus(fields.status) ?? (terminal ? 'completed' : (previous?.status ?? 'running'))

  const task: DelegatedTask = { key, goal: goal ?? previous?.goal ?? '', status }
  const keptSummary = summary ?? previous?.summary
  if (keptSummary !== undefined) task.summary = keptSummary
  // `now` is what the task is doing while it runs; a finished task says its summary instead.
  const running = status === 'queued' || status === 'running'
  const keptDoing = running ? (doing ?? previous?.now) : undefined
  if (keptDoing !== undefined) task.now = keptDoing
  const startedAt = previous?.startedAt ?? (status === 'running' ? now : undefined)
  if (startedAt !== undefined) task.startedAt = startedAt
  const keptDuration = durationS ?? previous?.durationS
  if (keptDuration !== undefined) task.durationS = keptDuration

  if (previous !== undefined && sameValue(task, previous)) return state
  const nextTasks =
    previous === undefined
      ? [...tasks, task]
      : tasks.map(item => (item === previous ? task : item))
  return withTurn(state, turn, replacePart(turn, at.index, { ...part, tasks: nextTasks }), live.open)
}

/** The task status a subagent frame names, or undefined when it names none. */
function delegatedStatus(value: unknown): DelegatedTask['status'] | undefined {
  switch (value) {
    case 'queued':
      return 'queued'
    case 'running':
      return 'running'
    case 'completed':
      return 'completed'
    case 'failed':
    case 'error':
    case 'timeout':
      return 'failed'
    case 'interrupted':
      return 'interrupted'
    default:
      return undefined
  }
}

/** The turn's running delegation call, else its latest running part (§4.2). */
function delegationAt(turn: TurnItem): PartAt | undefined {
  let delegate: PartAt | undefined
  let running: PartAt | undefined
  for (let index = 0; index < turn.parts.length; index++) {
    const part = turn.parts[index]
    if (part?.kind !== 'tool' || part.state !== 'running') continue
    running = { index, part }
    if (part.toolKind === 'delegate') delegate = { index, part }
  }
  return delegate ?? running
}

/** `status.update`: the latest status line while the turn runs (R34). */
function onStatusUpdate(state: TranscriptState, payload: unknown): TranscriptState {
  const fields = fieldsOf(payload)
  if (typeof fields.kind !== 'string' || typeof fields.text !== 'string') return state
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn } = live
  if (turn.status?.kind === fields.kind && turn.status.text === fields.text) return state
  const status = { kind: fields.kind, text: fields.text }
  return withTurn(state, turn, { ...turn, status }, live.open)
}

/**
 * `message.complete`: replaces the streamed reply with the host's text, closes the turn and sets
 * its state from `status`. A `status: 'error'` turn fails with the host's message (§4.3, case 1).
 */
function onMessageComplete(
  state: TranscriptState,
  payload: unknown,
  now: number
): TranscriptState {
  const live = liveTurn(state)
  if (live === undefined) return state
  const { item: turn, open } = live
  const fields = fieldsOf(payload)

  const turnId = textOf(fields.turn_id)
  if (turnId !== undefined && open.turnId !== undefined && turnId !== open.turnId) return state

  const outcome = turnStateOf(fields.status)
  const body = textOf(fields.text)
  const parts = body === undefined ? turn.parts : finalText(turn, body, open)
  const next: TurnItem = { ...turn, parts: settledParts(parts, now), state: outcome, endedAt: now }
  if (outcome === 'failed') next.error = turnErrorOf(fields)
  // The turn is settled: the next events belong to the next one.
  const settled: TranscriptState = {
    ...state,
    items: state.items.map(item => (item === turn ? next : item))
  }
  delete settled.openTurn
  return settled
}

function turnStateOf(status: unknown): TurnItem['state'] {
  if (status === 'error') return 'failed'
  if (status === 'interrupted') return 'interrupted'
  return 'complete'
}

/** §4.3 case 1: the host's message, else its failure reason, and whether it can be retried. */
function turnErrorOf(fields: Record<string, unknown>): TurnError {
  const message = textOf(fields.error) ?? textOf(fields.failure_reason) ?? ''
  const surface = isRecord(fields.error_surface) ? fields.error_surface : undefined
  return typeof surface?.retryable === 'boolean'
    ? { message, retryable: surface.retryable }
    : { message }
}

/**
 * The parts with the completion's text in place of the reply it carries (§4.4: the completion
 * carries the whole last reply). Earlier text stays where the host put it, between tool rows.
 */
function finalText(turn: TurnItem, body: string, open: OpenTurn): TurnPart[] {
  const lastText = turn.parts.findLastIndex(part => part.kind === 'text')
  const lastTool = turn.parts.findLastIndex(part => part.kind === 'tool')
  if (lastText > lastTool) {
    const parts = turn.parts.slice()
    const part = parts[lastText]
    // The stream already holds exactly this reply: nothing to replace.
    if (part === undefined || part.kind !== 'text' || part.text === body) return turn.parts
    // A repaint put several segments in this part (§4.4): the reply is its end, and the text before
    // it, which was on screen already, stays as a part of its own.
    if (open.guessed === true && part.text.length > body.length && part.text.endsWith(body)) {
      const head: TextPart = { ...part, text: part.text.slice(0, part.text.length - body.length), streaming: false }
      const reply: TextPart = {
        kind: 'text',
        id: `${turn.id}/text/${open.textParts}`,
        segment: part.segment + 1,
        text: body,
        streaming: false
      }
      parts.splice(lastText, 1, head, reply)
      return parts
    }
    parts[lastText] = { ...part, text: body, streaming: false }
    return parts
  }
  // No text arrived for the last reply (the stream was lost): it still gets drawn.
  const part: TextPart = {
    kind: 'text',
    id: `${turn.id}/text/${open.textParts}`,
    segment: open.segment ?? 0,
    text: body,
    streaming: false
  }
  return [...turn.parts, part]
}

/** `plugin.card`: adds the card where it arrived; the same card_id again changes nothing (R39). */
function onPluginCard(state: TranscriptState, payload: unknown, now: number): TranscriptState {
  const fields = fieldsOf(payload)
  const cardId = textOf(fields.card_id)
  const pluginId = textOf(fields.plugin_id)
  if (cardId === undefined || pluginId === undefined) return state
  const id = `card:${cardId}`
  if (state.items.some(item => item.id === id)) return state

  const item: PluginCardItem = {
    kind: 'pluginCard',
    id,
    pluginId,
    cardId,
    text: textOf(fields.text) ?? '',
    at: now
  }
  return { ...state, items: [...state.items, item] }
}

/** `error` with no open turn: the session's failure, as a warning notice (design 0005 §4.2). */
function onError(state: TranscriptState, payload: unknown): TranscriptState {
  if (liveTurn(state) !== undefined) return state
  const message = textOf(fieldsOf(payload).message)
  if (message === undefined) return state
  return addNotice(state, 'warning', message)
}

/**
 * Applies one gateway event to the transcript (design 0005 §4.2). The same state object comes back
 * when the event changes nothing, and every untouched item keeps its identity.
 */
export function applyEvent(
  state: TranscriptState,
  event: GatewayEvent,
  now: number
): TranscriptState {
  const payload: unknown = event.payload
  switch (event.type) {
    case 'message.start':
      return onMessageStart(state, payload, now)
    case 'message.delta':
      return onMessageDelta(state, payload, now)
    case 'message.interim':
      return onMessageInterim(state, payload)
    case 'reasoning.delta':
    case 'thinking.delta':
      return onReasoningDelta(state, payload, now)
    case 'reasoning.available':
      return onReasoningAvailable(state, payload)
    case 'tool.start':
      return onToolStart(state, payload, now)
    case 'tool.progress':
      return onToolProgress(state, payload)
    case 'tool.complete':
      return onToolComplete(state, payload, now)
    case 'subagent.start':
    case 'subagent.progress':
    case 'subagent.tool':
    case 'subagent.thinking':
      return onSubagent(state, payload, false, now)
    case 'subagent.complete':
      return onSubagent(state, payload, true, now)
    case 'status.update':
      return onStatusUpdate(state, payload)
    case 'message.complete':
      return onMessageComplete(state, payload, now)
    case 'plugin.card':
      return onPluginCard(state, payload, now)
    case 'error':
      return onError(state, payload)
    default:
      // `session.replay_gap` and everything else: no item of its own (§4.2).
      return state
  }
}
