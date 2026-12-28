// Throwaway (#193): the system's reduce motion setting, kept current.
import { useSyncExternalStore } from 'react'
import { AccessibilityInfo } from 'react-native'

let reduced = false
const listeners = new Set<() => void>()
const set = (next: boolean) => {
  reduced = next
  for (const listener of listeners) listener()
}
void AccessibilityInfo.isReduceMotionEnabled()?.then(set, () => {})
AccessibilityInfo.addEventListener?.('reduceMotionChanged', set)

export function useReduceMotion(): boolean {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    () => reduced
  )
}
