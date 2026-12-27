import { useSyncExternalStore } from 'react'

const QUERY = '(hover: hover)'
const media = () => (typeof window === 'undefined' ? undefined : window.matchMedia?.(QUERY))

function subscribe(change: () => void): () => void {
  const query = media()
  query?.addEventListener('change', change)
  return () => query?.removeEventListener('change', change)
}

const read = () => media()?.matches ?? false

/**
 * Whether the pointer can hover (design 0005 §7.1): the action row or the long press. Read from the
 * media query and kept live, so an iPad that gains a trackpad shows the row; never from the
 * platform or the user agent.
 */
export function useHover(): boolean {
  return useSyncExternalStore(subscribe, read, read)
}
