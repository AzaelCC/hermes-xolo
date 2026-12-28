// Throwaway (#193): something on the page wants back for itself (an open panel), so the page must
// not take the system gesture. Its own BackHandler then gets the press, and nothing drags.
import { useEffect, useSyncExternalStore } from 'react'

let holds = 0
const listeners = new Set<() => void>()
const change = (by: number) => {
  holds += by
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useNavHold(active: boolean): void {
  useEffect(() => {
    if (!active) return
    change(1)
    return () => change(-1)
  }, [active])
}

export function useNavHeld(): boolean {
  return useSyncExternalStore(subscribe, () => holds > 0)
}
