export function createStore<State>(initial: State) {
  let state = initial
  const listeners = new Set<() => void>()

  return {
    getState: () => state,
    setState(next: State) {
      if (Object.is(state, next)) return
      state = next
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
