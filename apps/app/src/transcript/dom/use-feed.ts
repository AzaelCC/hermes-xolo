import { useLayoutEffect, useRef, useState } from 'react'
import { applyFeed, EMPTY_FEED_STATE, type FeedState, type TranscriptFeed } from '../feed'
import type { TranscriptHost } from './host'

export function useFeed(feed: TranscriptFeed | undefined, requestReset: TranscriptHost['requestReset']): FeedState {
  const [applied, setApplied] = useState(EMPTY_FEED_STATE)
  const lastReceived = useRef<number | undefined>(undefined)
  const waitingForReset = useRef(false)
  const resetRequest = useRef<Promise<void> | null>(null)

  useLayoutEffect(() => {
    // Expo resends the latest feed when other props change or the document reports ready.
    if (feed === undefined || lastReceived.current === feed.seq) return
    lastReceived.current = feed.seq
    if (!waitingForReset.current || feed.reset !== undefined) {
      const next = applyFeed(applied, feed)
      if (next.applied) {
        waitingForReset.current = false
        resetRequest.current = null
        setApplied(next.state)
        return
      }
      waitingForReset.current = true
    }

    if (resetRequest.current !== null) return
    const request = requestReset()
    resetRequest.current = request
    void request.catch(() => {
      // Keep the last consistent view and ask again on the next batch.
      if (resetRequest.current === request) resetRequest.current = null
    })
  }, [applied, feed, requestReset])

  return applied
}
