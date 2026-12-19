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

/** One rail per run of work, interrupted wherever the host wrote reply text. */
function sectionsOf(parts: readonly TurnPart[]): Section[] {
  const sections: Section[] = []
  for (const part of parts) {
    if (part.kind === 'text') {
      if (part.text !== '') sections.push({ kind: 'reply', part })
    } else {
      const last = sections.at(-1)
      if (last?.kind === 'work') last.parts.push(part)
      else sections.push({ kind: 'work', parts: [part] })
    }
  }
  return sections
}

export function TurnItem({ item }: { item: Item }) {
  return (
    <div className="flex flex-col gap-(--xolo-transcript-gap)">
      {sectionsOf(item.parts).map(section => section.kind === 'reply' ? (
        <Part key={section.part.id} part={section.part} />
      ) : (
        <div key={section.parts[0]?.id} className="flex flex-col gap-1.5 border-l-2 border-quiet pl-3">
          {section.parts.map(part => <Part key={part.id} part={part} />)}
        </div>
      ))}
      {item.state === 'running' && <p className="text-small text-tertiary">Replying…</p>}
      {item.state === 'failed' && <p className="text-small text-danger">{item.error?.message ?? 'The reply failed.'}</p>}
    </div>
  )
}
