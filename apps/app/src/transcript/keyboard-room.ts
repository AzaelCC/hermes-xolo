// How the transcript stays above a keyboard that covers it without resizing it. Its view is raised
// by what the keyboard covers past `rest`, and the document pads itself by the same two parts, so
// that both ends of the conversation can still be scrolled to. Pure, so it is tested by itself.

/** What the document says about itself. */
export interface KeyboardRoom {
  /** The room under the last line that holds nothing, in a short conversation. */
  slack: number
  following: boolean
  /** The `top` of the padding the document has drawn. */
  covered: number
}

/** The document's padding, in px: `top` is how far its view is raised. */
export interface Covered {
  top: number
  bottom: number
}

export interface Placement {
  covered: Covered
  /** How much the keyboard covers before the view moves; undefined to leave it as it was. */
  rest: number | undefined
}

/** Far past any keyboard: the view stays where it is. */
export const STILL = 1e6

export function placeAboveKeyboard(
  keyboard: { height: number; moving: boolean },
  room: KeyboardRoom,
  previous: Covered
): Placement {
  if (keyboard.height === 0) {
    // On its way out: nothing changes until it has left.
    if (keyboard.moving) return { covered: previous, rest: undefined }
    // Ready before it next opens, so that the first frame already moves as it should: a reader at
    // the end rides up with it, and one scrolled up stays on the line they are reading.
    return { covered: { top: 0, bottom: 0 }, rest: room.following ? room.slack : STILL }
  }
  const bottom = room.following ? Math.min(room.slack, keyboard.height) : keyboard.height
  const top = keyboard.height - bottom
  // With the keyboard open, the view moves only once the document has moved its content the other
  // way, or the text would be seen to jump.
  const ready = !keyboard.moving && room.covered === top
  return { covered: { top, bottom }, rest: ready ? bottom : undefined }
}

/** What the WebView sends is untrusted runtime input. */
export function checkedRoom(value: unknown): KeyboardRoom | undefined {
  const { slack, following, covered } = (value ?? {}) as KeyboardRoom
  const length = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0
  if (!length(slack) || !length(covered) || typeof following !== 'boolean') return undefined
  return { slack, following, covered }
}
