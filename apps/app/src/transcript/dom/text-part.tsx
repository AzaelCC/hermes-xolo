import type { TextPart as Part } from '../model'
import { ReplyMarkdown } from './reply-markdown'

export function TextPart({ part }: { part: Part }) {
  return <ReplyMarkdown part={part} />
}
