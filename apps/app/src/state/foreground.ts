// Whether the app's window can be seen: design 0002 §7.5's foreground, shared by the stores that
// react when it leaves (design 0004 §5 live states, §10 the composer's draft).
import { createStore } from './store'

export function createForegroundStore() {
  const { getState, setState, subscribe } = createStore(true)
  return {
    getState,
    subscribe,
    /** Mobile's AppState background, or desktop's hidden window. */
    shown(visible: boolean): void {
      setState(visible)
    }
  }
}

export type ForegroundStore = ReturnType<typeof createForegroundStore>
