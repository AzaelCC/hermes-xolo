import type { MessageBox } from '../lift'

/** Room a reply's text takes around itself once lit; a bubble has its own. */
const PADDING = 8

/**
 * Where a message's text shows, from the top left of the scroller: all of it, with the tool rows
 * between. Null where there is no such message to see.
 */
export function messageBox(scroller: Element | null, itemId: string): MessageBox | null {
  const message = scroller && Array.from(scroller.querySelectorAll('[data-message-id]'))
    .find(element => element.getAttribute('data-message-id') === itemId)
  const parts = message ? Array.from(message.querySelectorAll('[data-press]')) : []
  if (!scroller || !message || parts.length === 0) return null
  const boxes = parts.map(part => part.getBoundingClientRect())
  const origin = scroller.getBoundingClientRect()
  // A user's message is its bubble, which has its own room.
  const pad = message.querySelector('[data-press="bubble"]') ? 0 : PADDING
  const left = Math.min(...boxes.map(box => box.left)) - pad
  const top = Math.min(...boxes.map(box => box.top)) - pad
  return {
    x: left - origin.left,
    y: top - origin.top,
    width: Math.max(...boxes.map(box => box.right)) + pad - left,
    height: Math.max(...boxes.map(box => box.bottom)) + pad - top,
    view: scroller.clientHeight
  }
}
