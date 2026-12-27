import type { CodeHighlighterPlugin } from '@streamdown/code'
import { useEffect, useState } from 'react'

let loaded: CodeHighlighterPlugin | undefined
let loading: Promise<CodeHighlighterPlugin> | undefined

function load(): Promise<CodeHighlighterPlugin> {
  loading ??= import('./highlighter').then(
    module => (loaded = module.highlighter),
    (error: unknown) => {
      // The next code block to mount tries again.
      loading = undefined
      throw error
    }
  )
  return loading
}

/** The highlighter, once it has loaded. A `wanted` block starts the load after it has painted. */
export function useHighlighter(wanted: boolean): CodeHighlighterPlugin | undefined {
  const [highlighter, setHighlighter] = useState(() => loaded)
  useEffect(() => {
    if (!wanted || highlighter) return
    let mounted = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // A frame callback runs before the paint, a timer it sets runs after.
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        void load().then(
          found => { if (mounted) setHighlighter(() => found) },
          // Without the highlighter the code stays plain, which reads and copies the same.
          () => {}
        )
      })
    })
    return () => {
      mounted = false
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [wanted, highlighter])
  return highlighter
}
