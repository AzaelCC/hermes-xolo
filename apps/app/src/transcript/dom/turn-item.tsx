import { assertNever, type TextPart as Reply, type TurnItem as Item, type TurnPart } from '../model'
import { ReasoningPart } from './reasoning-part'
import { TextPart } from './text-part'
import { ToolPart } from './tool-part'

function Part({ part }: { part: TurnPart }) {
  switch (part.kind) {
    case 'text': return <TextPart part={part} />
    case 'reasoning': return <ReasoningPart />
    case 'tool': return <ToolPart part={part} />
    default: return assertNever(part)
  }
}

type Section = { kind: 'reply'; part: Reply } | { kind: 'work'; parts: TurnPart[] }

function hasPartContent(part: TurnPart): boolean {
  return part.kind !== 'text' || part.text !== ''
}

function statusText(item: Item): string | undefined {
  if (item.state === 'running') return 'Replying…'
  if (item.state === 'failed') return item.error?.message ?? 'The reply failed.'
  return undefined
}

/** The list skips turns whose renderer has no visible parts or status. */
export function hasTurnContent(item: Item): boolean {
  return statusText(item) !== undefined || item.parts.some(hasPartContent)
}

/** One rail per run of work, interrupted wherever the host wrote reply text. */
function sectionsOf(parts: readonly TurnPart[]): Section[] {
  const sections: Section[] = []
  for (const part of parts) {
    if (!hasPartContent(part)) continue
    if (part.kind === 'text') {
      sections.push({ kind: 'reply', part })
    } else {
      const last = sections.at(-1)
      if (last?.kind === 'work') last.parts.push(part)
      else sections.push({ kind: 'work', parts: [part] })
    }
  }
  return sections
}

export function TurnItem({ item }: { item: Item }) {
  const status = statusText(item)
  return (
    <div className="flex flex-col gap-(--xolo-transcript-gap)">
      {sectionsOf(item.parts).map(section => section.kind === 'reply' ? (
        <Part key={section.part.id} part={section.part} />
      ) : (
        <div key={section.parts[0]?.id} className="flex flex-col gap-1.5 border-l-2 border-quiet pl-3">
          {section.parts.map(part => <Part key={part.id} part={part} />)}
        </div>
      ))}
      {status !== undefined && (
        <p className={`text-small ${item.state === 'failed' ? 'text-danger' : 'text-tertiary'}`}>{status}</p>
      )}
    </div>
  )
}
