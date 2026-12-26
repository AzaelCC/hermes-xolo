// What a tool row and the fold say and show (design 0005 §6.8). Pure, so it is tested without a DOM.

import type { ToolPart, TurnItem } from '../model'

/** The output lines an opened row shows before Show all. */
export const OUTPUT_PREVIEW_LINES = 12
/** The most output lines ever drawn; the rest is only copied. */
export const OUTPUT_MAX_LINES = 2_000

/** "0 s", "12 s", "1 m 3 s". */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(whole / 60)
  return minutes === 0 ? `${whole} s` : `${minutes} m ${whole % 60} s`
}

/** The row's one line: the host's summary once it has ended, else its label, context or name. */
export function rowText(part: ToolPart): string {
  const summary = part.state === 'running' ? undefined : part.summary
  const text = summary ?? part.label ?? part.context ?? part.name
  return part.state === 'failed' ? `${text} · failed` : text
}

/** A run command as `$ command`; any other call's arguments as pretty-printed JSON. */
export function argumentsText(part: ToolPart): string | undefined {
  const command = part.args?.command
  if (part.toolKind === 'run' && typeof command === 'string') return `$ ${command}`
  if (part.args !== undefined && Object.keys(part.args).length > 0) {
    return JSON.stringify(part.args, null, 2)
  }
  return part.argsText
}

export interface DiffLine {
  kind: 'added' | 'removed' | 'context' | 'note'
  text: string
}

// The host renders `inline_diff` for a terminal: SGR colour codes around each line.
const COLOR_CODES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

/**
 * The lines of an `inline_diff` (agent/display.py, `render_edit_diff_with_delta`): colour codes and
 * its "┊ review diff" heading dropped, as Hermes Desktop's `stripInlineDiffChrome` does. File names,
 * hunk headers and the "omitted lines" summary are notes.
 */
export function diffLines(diff: string): DiffLine[] {
  const lines = diff.replace(COLOR_CODES, '').replace(/\n+$/, '').split('\n')
  if (lines[0]?.trimStart().startsWith('┊')) lines.shift()
  let inHunk = false
  return lines.map((line): DiffLine => {
    if (line.startsWith('@@')) {
      inHunk = true
      return { kind: 'note', text: line }
    }
    if (!inHunk && (line.startsWith('--- ') || line.startsWith('+++ '))) return { kind: 'note', text: line }
    if (line.startsWith('+')) return { kind: 'added', text: line.slice(1) }
    if (line.startsWith('-')) return { kind: 'removed', text: line.slice(1) }
    if (line.startsWith(' ')) return { kind: 'context', text: line.slice(1) }
    return { kind: 'note', text: line }
  })
}

export interface OutputView {
  text: string
  /** How many lines the whole output has. */
  total: number
  /** Cut at the preview: it fades, and Show all opens the rest. */
  cut: boolean
  /** Opened, but longer than what is ever drawn. */
  capped: boolean
}

export function outputView(output: string, showAll: boolean): OutputView {
  const lines = output.replace(/\n$/, '').split('\n')
  const total = lines.length
  const limit = showAll ? OUTPUT_MAX_LINES : OUTPUT_PREVIEW_LINES
  return {
    text: lines.slice(0, limit).join('\n'),
    total,
    cut: !showAll && total > OUTPUT_PREVIEW_LINES,
    capped: showAll && total > OUTPUT_MAX_LINES
  }
}

/**
 * A row read from the host's history: this device never saw it run, so it has neither a start time
 * nor a duration, and the history keeps no output for it (§4.1).
 */
export function isFromHistory(part: ToolPart): boolean {
  return part.state !== 'running' && part.startedAt === undefined && part.durationS === undefined
}

/** "12 steps · 1 m 3 s" for a completed turn with tool rows; a running or failed turn never folds. */
export function foldText(turn: TurnItem): string | undefined {
  if (turn.state !== 'complete') return undefined
  const steps = turn.parts.filter(part => part.kind === 'tool').length
  if (steps === 0) return undefined
  const count = steps === 1 ? '1 step' : `${steps} steps`
  if (turn.startedAt === undefined || turn.endedAt === undefined) return count
  return `${count} · ${formatDuration((turn.endedAt - turn.startedAt) / 1000)}`
}
