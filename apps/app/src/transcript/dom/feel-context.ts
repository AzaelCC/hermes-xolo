// THROWAWAY (#193): what the transcript's rows need to know about the motion being tried.
import { createContext } from 'react'
import type { Variants } from '../../feel/variants'

export interface Motion {
  steps: Variants['steps']
  send: Variants['send']
  reduce: boolean
  /** The activity bar's measured height. */
  bar: number
}

/** Kept above the rows: a virtual row that remounts must not play anything again. */
export function createFeelMemory() {
  return {
    /** Turns this document saw running: only those get the end transition. */
    ran: new Set<string>(),
    /** Turns whose end transition has played. */
    settled: new Set<string>(),
    /** Reply parts by id: the text already shown, and when each new run of it came. */
    text: new Map<string, { length: number; chunks: { start: number; end: number; at: number }[] }>(),
    /** When each sent prompt first showed. */
    sent: new Map<string, number>()
  }
}

export interface Feel extends Motion {
  memory: ReturnType<typeof createFeelMemory>
  /** The prompt a native flight is carrying, hidden until it lands. */
  flying: string | undefined
  panel: string | null
  togglePanel(turnId: string): void
  lineShown(): void
}

export const FeelContext = createContext<Feel>({
  steps: 'today', send: 'today', reduce: false, bar: 0, memory: createFeelMemory(),
  flying: undefined, panel: null, togglePanel: () => {}, lineShown: () => {}
})
