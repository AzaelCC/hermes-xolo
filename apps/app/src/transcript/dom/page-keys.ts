// Page Up and Page Down scroll the transcript on desktop (design 0005 §10, PRD R59), from wherever
// focus is, unless what has focus needs the key (R60).

export interface PageKey {
  key: string
  defaultPrevented: boolean
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  target: unknown
  preventDefault(): void
}

interface Scroller {
  clientHeight: number
  scrollBy(options: { top: number }): void
}

interface KeyTarget {
  scrollHeight: number
  clientHeight: number
  parentElement: KeyTarget | null
  getAttribute(name: string): string | null
}

/** The overlap a page keeps, so the reader does not lose their line. */
const PAGE = 0.9

/** True when a box between the target and the transcript, or the field itself, scrolls on its own. */
function ownsKey(target: unknown, transcript: unknown, overflows: (node: never) => boolean): boolean {
  for (let node = target as KeyTarget | null; node && node !== transcript; node = node.parentElement) {
    const role = node.getAttribute('role')
    if (role === 'dialog' || role === 'menu') return true
    if (node.scrollHeight > node.clientHeight && overflows(node as never)) return true
  }
  return false
}

/** Scrolls a page for the key, and says whether it did. */
export function pageScroll(event: PageKey, transcript: Scroller, overflows: (node: never) => boolean): boolean {
  if (event.key !== 'PageUp' && event.key !== 'PageDown') return false
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
  if (ownsKey(event.target, transcript, overflows)) return false
  event.preventDefault()
  transcript.scrollBy({ top: (event.key === 'PageUp' ? -1 : 1) * transcript.clientHeight * PAGE })
  return true
}

/** Whether a box scrolls vertically by itself. */
export function scrollsVertically(node: Element): boolean {
  const overflow = getComputedStyle(node).overflowY
  // A textarea's computed overflow is `auto`, and `visible` boxes never scroll.
  return overflow === 'auto' || overflow === 'scroll'
}
