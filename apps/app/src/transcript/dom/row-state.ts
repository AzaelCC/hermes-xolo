// What the user opened, kept above the rows by id: a virtual row unmounts when it scrolls away, and
// a repaint redraws it, so the state cannot live in the row (design 0005 §3.3).

import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'

export interface OpenStore {
  has(key: string): boolean
  toggle(key: string): void
  subscribe(listener: () => void): () => void
}

export function createOpenStore(): OpenStore {
  const open = new Set<string>()
  const listeners = new Set<() => void>()
  return {
    has: key => open.has(key),
    toggle(key) {
      if (!open.delete(key)) open.add(key)
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}

export interface RowContext {
  open: OpenStore
  copy(text: string): Promise<void>
}

export const RowContext = createContext<RowContext>({ open: createOpenStore(), copy: async () => {} })

/** Whether `key` is open, and the toggle. Only the rows that read `key` redraw when it changes. */
export function useOpen(key: string): [boolean, () => void] {
  const { open } = useContext(RowContext)
  const read = () => open.has(key)
  const isOpen = useSyncExternalStore(open.subscribe, read, read)
  const toggle = useCallback(() => open.toggle(key), [key, open])
  return [isOpen, toggle]
}
