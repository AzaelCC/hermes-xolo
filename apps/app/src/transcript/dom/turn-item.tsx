import { assertNever, type TextPart as Reply, type TurnItem as Item, type TurnPart } from '../model'
import { Glyph } from './glyph'
import { ReasoningPart } from './reasoning-part'
import { useOpen } from './row-state'
import { TextPart } from './text-part'
import { ToolPart } from './tool-part'
import { foldText } from './tool-view'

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
  const fold = foldText(item)
  const [unfolded, toggleFold] = useOpen(`fold:${item.id}`)
  const folded = fold !== undefined && !unfolded
  const sections = sectionsOf(item.parts)
  // The fold chip sits where the turn's first tool row is, and stands for all of them.
  const firstRows = sections.findIndex(
    section => section.kind === 'work' && section.parts.some(part => part.kind === 'tool')
  )
  return (
    <div className="flex flex-col gap-(--xolo-transcript-gap)">
      {sections.map((section, index) => {
        if (section.kind === 'reply') return <Part key={section.part.id} part={section.part} />
        const parts = folded ? section.parts.filter(part => part.kind !== 'tool') : section.parts
        const chip = fold !== undefined && index === firstRows
        if (!chip && parts.length === 0) return null
        return (
          <div key={section.parts[0]?.id} className="flex flex-col items-start gap-1.5">
            {chip && (
              <button
                type="button"
                aria-expanded={unfolded}
                onClick={toggleFold}
                className="flex cursor-pointer items-center gap-2 rounded-chip border-0 bg-transparent px-0 py-1.5 text-small text-secondary"
              >
                <Glyph name="step" className="text-link" />
                {fold}
                <Glyph name={unfolded ? 'chevronDown' : 'chevronRight'} size={14} className="text-tertiary" />
              </button>
            )}
            {parts.length > 0 && (
              <div className="ml-[7px] flex flex-col gap-1.5 self-stretch border-l-2 border-quiet pl-3">
                {parts.map(part => <Part key={part.id} part={part} />)}
              </div>
            )}
          </div>
        )
      })}
      {status !== undefined && (
        <p className={`text-small ${item.state === 'failed' ? 'text-danger' : 'text-tertiary'}`}>{status}</p>
      )}
    </div>
  )
}
