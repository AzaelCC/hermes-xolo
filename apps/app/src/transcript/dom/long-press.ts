// The touch way to a message's actions (design 0005 §7.1): a finger held 500 ms. It reads pointer
// events rather than the platform, so it works wherever a touch arrives, and it stands aside for
// scrolling, for controls and for text the user has already selected. Pure but for the timer.

export const LONG_PRESS_MS = 500
/** How far a finger may wander and still be holding still. */
const SLOP = 10
/** A touch this soon after a scroll is the finger stopping it. */
const SCROLL_SETTLE_MS = 100
/** What a finger on a message can press or select for itself. */
const OWN_GESTURE = 'a, button, input, textarea, select, summary, pre'

export interface Press {
  pointerType: string
  isPrimary: boolean
  clientX: number
  clientY: number
  /** When the event happened, in ms: not when the page got round to it. */
  timeStamp: number
  target: EventTarget | null
}

export interface LongPressOptions {
  open(itemId: string): void
  selection(): Selection | null
}

function isOnSelection(selection: Selection | null, x: number, y: number): boolean {
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return false
  return Array.from(selection.getRangeAt(0).getClientRects()).some(rect =>
    x >= rect.left - SLOP && x <= rect.right + SLOP && y >= rect.top - SLOP && y <= rect.bottom + SLOP)
}

export function createLongPress({ open, selection }: LongPressOptions) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let start = { x: 0, y: 0, at: 0 }
  let movedAt = -Infinity
  /** The finger is holding a message: the platform's own long-press menu would double the sheet. */
  let holding = false
  /** This touch opened the sheet, so it is not also a tap. */
  let opened = false
  /** The message the finger is on, while the hold is still running. */
  let pending: string | undefined

  function disarm(): void {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  function release(): void {
    disarm()
    holding = false
    pending = undefined
  }

  function fire(): void {
    const id = pending
    disarm()
    pending = undefined
    if (id === undefined) return
    opened = true
    // Where the platform selected a word under the same finger, the sheet takes over.
    selection()?.removeAllRanges()
    open(id)
  }

  return {
    down(press: Press): void {
      release()
      opened = false
      if (press.pointerType === 'mouse' || !press.isPrimary) return
      if (Date.now() - movedAt < SCROLL_SETTLE_MS) return
      const target = press.target as Element | null
      // The text of a message is marked `data-press`, inside the message that names the item.
      const text = target?.closest?.('[data-press]')
      const id = text?.closest('[data-message-id]')?.getAttribute('data-message-id')
      if (target === null || id == null || target.closest(OWN_GESTURE) !== null) return
      if (isOnSelection(selection(), press.clientX, press.clientY)) return
      start = { x: press.clientX, y: press.clientY, at: press.timeStamp }
      holding = true
      pending = id
      timer = setTimeout(fire, LONG_PRESS_MS)
    },
    /**
     * The finger lifts. A page busy when it landed starts the timer late and can find the lift
     * queued ahead of it, so a hold that lasted long enough opens here.
     */
    up(press: Press): void {
      if (press.timeStamp - start.at >= LONG_PRESS_MS) fire()
      release()
    },
    move(press: Press): void {
      if (Math.hypot(press.clientX - start.x, press.clientY - start.y) > SLOP) release()
    },
    release,
    /**
     * The finger lifts. After a long press, a browser would still make a click of it, which would
     * land on the sheet's scrim and close what the press opened.
     */
    touchEnd(event: { preventDefault(): void }): void {
      if (opened) event.preventDefault()
      opened = false
    },
    /** The content moved under the finger. */
    scrolled(): void {
      movedAt = Date.now()
      release()
    },
    /** Android asks for its menu during a long press. */
    contextMenu(event: { preventDefault(): void }): void {
      if (holding) event.preventDefault()
    }
  }
}

export type LongPress = ReturnType<typeof createLongPress>
