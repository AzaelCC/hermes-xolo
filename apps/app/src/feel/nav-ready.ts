// Throwaway (#193): the session says its first content is painted, so the page can start moving.
const waiting = new Set<() => void>()
let readyAt = 0

export function contentReady(): void {
  readyAt = Date.now()
  // Read beside the navigator's own line, to see how late content is when the cap wins.
  console.log(`[xolo-feel] painted at ${readyAt}`)
  for (const listener of [...waiting]) listener()
}

/**
 * Runs `start` when content is ready, or after `cap` ms. Content reported since `since` counts.
 * Returns a cancel function.
 */
export function whenContentReady(
  cap: number, since: number, start: (waitedMs: number, capped: boolean) => void
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    clearTimeout(timer)
    waiting.delete(ready)
  }
  const done = (capped: boolean) => {
    cancel()
    start(Date.now() - since, capped)
  }
  const ready = () => done(false)
  if (readyAt >= since) ready()
  else {
    waiting.add(ready)
    timer = setTimeout(() => done(true), cap)
  }
  return cancel
}
