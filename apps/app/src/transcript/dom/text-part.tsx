import type { TextPart as Part } from '../model'

export function TextPart({ part }: { part: Part }) {
  return <p className="text-message whitespace-pre-wrap">{part.text}</p>
}
