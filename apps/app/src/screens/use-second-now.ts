// The current time while the connection bar counts down or waits out its 1 s delay, so the
// transcript does not re-render every second for a clock it does not show.
import { useEffect, useState } from 'react'

export function useSecondNow(active: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [active])
  return now
}
