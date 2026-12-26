import { useEffect, useState } from 'react'

/** Whole seconds since `startedAt`, ticking each second while something runs. */
export function useElapsed(startedAt: number | undefined, running: boolean): number | undefined {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running || startedAt === undefined) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [running, startedAt])
  return running && startedAt !== undefined ? Math.max(0, (now - startedAt) / 1000) : undefined
}
