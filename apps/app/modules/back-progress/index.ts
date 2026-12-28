// Throwaway (#193): the system back gesture's progress, so a page can follow the finger.
import { requireOptionalNativeModule, type EventSubscription } from 'expo'

export interface BackEvent {
  phase: 'start' | 'progress' | 'cancel' | 'commit'
  /** The finger, in dp from the window's left. Absent for cancel and commit. */
  x?: number
  edge?: 'left' | 'right'
}

interface BackProgressModule {
  setEnabled(enabled: boolean): Promise<void>
  addListener(event: 'onBack', listener: (event: BackEvent) => void): EventSubscription
}

/** Null off Android: the web build and the desktop renderer have no system back gesture. */
export const backProgressModule = requireOptionalNativeModule<BackProgressModule>('XoloBackProgress')
