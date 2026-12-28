// THROWAWAY (#193): what a turn is doing, and the one line that stands for its steps. Pure.
import { formatDuration } from '../transcript/duration'
import { rowText } from '../transcript/dom/tool-view'
import type { ToolPart, TranscriptItem, TurnItem, TurnPart } from '../transcript/model'

/**
 * The least room the bar takes over the transcript's end. It grows with the text size; the bar
 * measures itself and the document keeps that much free.
 */
export const BAR_MIN_HEIGHT = 52

const VERB: Partial<Record<ToolPart['toolKind'], string>> =
  { read: 'Reading', search: 'Searching', edit: 'Editing', write: 'Writing', run: 'Running', web: 'Browsing' }

function toolLabel(part: ToolPart): string {
  const verb = VERB[part.toolKind]
  const target = part.context ?? part.label
  return verb && target ? `${verb} ${target}` : rowText(part)
}

export function activityLabel(turn: TurnItem | undefined): string {
  if (turn === undefined) return 'Working'
  const running = [...turn.parts].reverse().find(part => part.kind === 'tool' && part.state === 'running')
  if (running?.kind === 'tool') return toolLabel(running)
  const last = turn.parts.at(-1)
  if (last?.kind === 'reasoning' && last.streaming) return 'Thinking'
  if (last?.kind === 'text' && last.streaming) return 'Writing'
  return turn.status?.text ?? 'Working'
}

/** What the bar is about: the running turn, or a prompt just sent that no turn has answered yet. */
export function activeTurn(items: readonly TranscriptItem[]): { turn: TurnItem | undefined } | undefined {
  const last = items.at(-1)
  if (last?.kind === 'turn' && last.state === 'running') return { turn: last }
  if (last?.kind === 'user' && last.id.startsWith('u:local:') && last.status !== 'failed') return { turn: undefined }
  const running = items.findLast(item => item.kind === 'turn' && item.state === 'running')
  return running?.kind === 'turn' ? { turn: running } : undefined
}

export const workParts = (turn: TurnItem): TurnPart[] => turn.parts.filter(part => part.kind !== 'text')

/** "3 steps · 13 s"; a turn that only thought says so. */
export function lineText(turn: TurnItem): string | undefined {
  const work = workParts(turn)
  if (work.length === 0) return undefined
  const steps = work.filter(part => part.kind === 'tool').length
  const count = steps === 0 ? 'Thought' : steps === 1 ? '1 step' : `${steps} steps`
  if (turn.startedAt === undefined || turn.endedAt === undefined) return count
  return `${count} · ${formatDuration(Math.max(1, (turn.endedAt - turn.startedAt) / 1000))}`
}
