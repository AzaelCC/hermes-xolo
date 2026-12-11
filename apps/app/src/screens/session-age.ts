// How the session lists say when a session was last active (design 0003 §6.4 and §6.5).
import { useEffect, useState } from 'react'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "now", "3 min", "5 h" or "2 d"; empty when the host gave no time. */
export function formatAge(updatedAt: number, now: number): string {
  if (updatedAt <= 0) return ''
  // The host's clock can run ahead of this device's.
  const elapsed = Math.max(0, now - updatedAt)
  if (elapsed < MINUTE) return 'now'
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min`
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h`
  return `${Math.floor(elapsed / DAY)} d`
}

/** Active on this calendar day or later, in the device's time zone. */
export function isToday(updatedAt: number, now: number): boolean {
  return updatedAt >= new Date(now).setHours(0, 0, 0, 0)
}

/** The current time, moving on every minute so the ages on screen do too. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE)
    return () => clearInterval(timer)
  }, [])
  return now
}
