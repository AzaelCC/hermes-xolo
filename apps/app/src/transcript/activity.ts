// What the activity bar says about a running turn (design 0005 §6.11). Pure.
import { rowText } from './dom/tool-view'
import type { ToolPart, TranscriptItem, TurnItem } from './model'

/** The turn the bar is about. */
export function runningTurn(items: readonly TranscriptItem[]): TurnItem | undefined {
  return items.findLast((item): item is TurnItem => item.kind === 'turn' && item.state === 'running')
}

/**
 * The host's status, which the model holds only while nothing newer has happened, else the running
 * row's line (the latest of several), else what the arriving part is, else "Working".
 */
export function activityLabel(turn: TurnItem): string {
  const status = turn.status?.text.trim()
  if (status) return status
  const running = turn.parts.findLast(
    (part): part is ToolPart => part.kind === 'tool' && part.state === 'running'
  )
  if (running !== undefined) return rowText(running)
  const last = turn.parts.at(-1)
  if (last?.kind === 'reasoning' && last.streaming) return 'Thinking'
  if (last?.kind === 'text' && last.streaming) return 'Writing'
  return 'Working'
}
