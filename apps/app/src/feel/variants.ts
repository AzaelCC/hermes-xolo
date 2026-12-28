// Throwaway prototype for #193: which version of each moment the app plays now.
import { useSyncExternalStore } from 'react'

export interface Variants {
  /** Opening a session and going back. */
  nav: 'slide' | 'shift' | 'today'
  /** Where a finished or running turn's steps are inspected. */
  steps: 'fold' | 'sheet' | 'settle' | 'today'
  /** How a sent message reaches the transcript, and how the reply arrives. */
  send: 'fly' | 'rise' | 'today'
}

let state: Variants = { nav: 'slide', steps: 'sheet', send: 'fly' }
const listeners = new Set<() => void>()

export const variants = {
  getState: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  set(next: Partial<Variants>) {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }
}

export function useVariants(): Variants {
  return useSyncExternalStore(variants.subscribe, variants.getState)
}
