import { useRef } from 'react'
import type { TextPart as Part } from '../model'
import { ReplyMarkdown } from './reply-markdown'
import { useTextMotion } from './text-motion'

export function TextPart({ part }: { part: Part }) {
  const box = useRef<HTMLDivElement>(null)
  useTextMotion(box, part.id, part.streaming)
  return <div ref={box}><ReplyMarkdown part={part} /></div>
}
