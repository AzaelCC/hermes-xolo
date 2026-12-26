// How the session lists say when a session was last active (design 0003 §6.4 and §6.5).
import { useEffect, useState } from 'react'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** A mean month, in days. */
const MONTH = 365.25 / 12
const TWO_MONTHS = Math.ceil(2 * MONTH)

/**
 * "now", "3 min", "5 h", "2 d", then "2 w" from 14 days, "3 mo" and "1 y" (design 0004 §4.1);
 * empty when the host gave no time.
 */
export function formatAge(updatedAt: number, now: number): string {
  if (updatedAt <= 0) return ''
  // The host's clock can run ahead of this device's.
  const elapsed = Math.max(0, now - updatedAt)
  if (elapsed < MINUTE) return 'now'
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min`
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h`
  const days = Math.floor(elapsed / DAY)
  if (days < 14) return `${days} d`
  if (days < TWO_MONTHS) return `${Math.floor(days / 7)} w`
  if (days < 365) return `${Math.floor(days / MONTH)} mo`
  return `${Math.floor(days / 365)} y`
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
