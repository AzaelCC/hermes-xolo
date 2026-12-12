// The current time while the connection bar counts down or waits out its 1 s delay, so the
// transcript does not re-render every second for a clock it does not show.
import { useLayoutEffect, useState } from 'react'

export function useSecondNow(active: boolean): number {
  const [now, setNow] = useState(Date.now)
  // Layout, not passive: the first paint when the clock starts must not use the stale time from
  // before a long idle stretch (it could say "Retrying in 301 s." for a second).
  useLayoutEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [active])
  return now
}
