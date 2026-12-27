import type { ReasoningPart as Part } from '../model'
import { Glyph } from './glyph'
import { ReplyMarkdown } from './reply-markdown'
import { useOpen } from './row-state'
import { formatDuration } from '../duration'

/** "Thinking" while it streams, then how long it took; history keeps no timings (§4.1). */
function label({ streaming, startedAt, endedAt }: Part): string {
  if (streaming) return 'Thinking'
  if (startedAt === undefined || endedAt === undefined) return 'Thought'
  return `Thought for ${formatDuration(Math.max(1, (endedAt - startedAt) / 1000))}`
}

export function ReasoningPart({ part }: { part: Part }) {
  // Open while it streams and folded after, each with its own toggle: what the user did while it
  // streamed does not reopen it once the reply text starts (§6.10).
  const [toggled, toggle] = useOpen(`${part.streaming ? 'thinking' : 'thought'}:${part.id}`)
  const open = part.streaming !== toggled
  return (
    <div className="flex flex-col items-start self-stretch">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex cursor-pointer items-center gap-2 border-0 bg-transparent px-0 py-1 text-small text-tertiary pointer-coarse:min-h-11"
      >
        {label(part)}
        <Glyph name={open ? 'chevronDown' : 'chevronRight'} size={14} />
      </button>
      {open && (
        <div className="xolo-thinking self-stretch">
          <ReplyMarkdown
            part={{ kind: 'text', id: part.id, segment: 0, text: part.text, streaming: part.streaming }}
          />
        </div>
      )}
    </div>
  )
}
