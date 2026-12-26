// A reply is announced once, when it is complete, never chunk by chunk (design 0005 §10, R5).

import { useLayoutEffect, useRef, useState } from 'react'
import type { TranscriptItem, TurnItem } from '../model'
import { plainText } from './plain-text'

export interface Announcement {
  /** Changes with every announcement, so the same words twice are still two. */
  seq: number
  text: string
}

type Seen = ReadonlyMap<string, TranscriptItem>

function replyText(turn: TurnItem): string {
  return plainText(turn.parts.flatMap(part => (part.kind === 'text' ? [part.text] : [])).join('\n\n'))
}

/** The replies that completed between the last items and these. */
function completed(seen: Seen, items: readonly TranscriptItem[]): string[] {
  const replies: string[] = []
  // Newest first: a turn not seen before is a new reply only after everything already seen, since
  // earlier pages of history arrive above it.
  let atTail = true
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!
    const before = seen.get(item.id)
    if (item.kind === 'turn' && item.state === 'complete' &&
        (before === undefined ? atTail : before.kind === 'turn' && before.state === 'running')) {
      const text = replyText(item)
      if (text !== '') replies.unshift(text)
    }
    if (before !== undefined) atTail = false
  }
  return replies
}

/**
 * Announces a completed reply one way: on desktop as the text returned for the polite live region,
 * on mobile through `announce`. A mobile WebView's live region would be spoken as well, so TalkBack
 * would say the reply twice. What a session holds when it opens is not news.
 */
export function useReplyAnnouncement(
  items: readonly TranscriptItem[],
  native: boolean,
  announce: (text: string) => Promise<void>
): Announcement | undefined {
  const [announcement, setAnnouncement] = useState<Announcement>()
  const seen = useRef<Seen>(null)
  const seq = useRef(0)

  useLayoutEffect(() => {
    // Before the first batch there is nothing to compare with.
    if (items.length === 0) return
    const before = seen.current
    seen.current = new Map(items.map(item => [item.id, item]))
    if (before === null) return
    const replies = completed(before, items)
    if (replies.length === 0) return
    const text = replies.join('\n\n')
    setAnnouncement({ seq: ++seq.current, text })
    // A lost announcement is not worth an error: the reply is on screen.
    if (native) void announce(text).catch(() => {})
  }, [announce, items, native])

  return native ? undefined : announcement
}
