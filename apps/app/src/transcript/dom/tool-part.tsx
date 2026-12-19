import type { ToolPart as Part } from '../model'

export function ToolPart({ part }: { part: Part }) {
  return <p className="w-fit rounded-chip bg-tool px-[10px] py-1.5 text-small text-secondary">{part.label ?? part.name}</p>
}
