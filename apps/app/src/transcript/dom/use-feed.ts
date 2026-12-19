import { useLayoutEffect, useRef, useState } from 'react'
import { applyFeed, EMPTY_FEED_STATE, type FeedState, type TranscriptFeed } from '../feed'
import type { TranscriptHost } from './host'

export function useFeed(feed: TranscriptFeed | undefined, requestReset: TranscriptHost['requestReset']): FeedState {
  const [applied, setApplied] = useState(EMPTY_FEED_STATE)
  const lastReceived = useRef<number | undefined>(undefined)
  const waitingForReset = useRef(false)

  useLayoutEffect(() => {
    // Expo resends the latest feed when other props change or the document reports ready.
    if (feed === undefined || lastReceived.current === feed.seq) return
    lastReceived.current = feed.seq
    if (waitingForReset.current && feed.reset === undefined) return

    const next = applyFeed(applied, feed)
    if (next.applied) {
      waitingForReset.current = false
      setApplied(next.state)
    } else {
      waitingForReset.current = true
      void requestReset()
    }
  }, [applied, feed, requestReset])

  return applied
}
