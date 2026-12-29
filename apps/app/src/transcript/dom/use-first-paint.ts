import { useEffect, useRef } from 'react'
import type { TranscriptHost } from './host'

/**
 * Reports, once, that the rows are on screen (design 0005 §5.2). `drawn` says React has put them in
 * the document. The first frame after that paints them, so the report waits for the one after.
 */
export function useFirstPaint(drawn: boolean, firstPaint: TranscriptHost['firstPaint']): void {
  // Expo may hand the document a new function with each batch of props: that must not start over.
  const report = useRef(firstPaint)
  useEffect(() => { report.current = firstPaint })
  const reported = useRef(false)

  useEffect(() => {
    if (!drawn || reported.current) return
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        reported.current = true
        // A report that does not arrive is covered by the screen's own timeout.
        void report.current().catch(() => {})
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [drawn])
}
