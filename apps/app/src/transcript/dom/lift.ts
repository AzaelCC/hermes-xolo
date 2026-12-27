// Where the message a sheet is about goes (design 0005 §7.1): it stays where it is, or its content
// moves by as little as clears the sheet. Pure geometry over the scroller's viewport.

/** Room a reply's text takes around itself once lifted; a bubble has its own. */
export const LIFT_PADDING = 8
/** Less of a message than this showing is not worth a hole in the scrim. */
const MIN_VISIBLE = 24

export interface LiftRequest {
  id: string
  /** The free space over the sheet or dialog ends here, from the top of the transcript. */
  above: number
  /** The free space under it starts here; past the transcript's end when there is none. */
  below: number
}

export interface LiftRect {
  x: number
  y: number
  width: number
  height: number
}

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** A stretch of the transcript that nothing covers. */
export interface Space {
  top: number
  bottom: number
}

/**
 * How far down the content moves to bring a message into a free stretch (negative is up). One that
 * fits comes wholly into it; a taller one moves only until it fills it.
 */
function shiftInto(box: Box, space: Space): number {
  if (box.bottom > space.bottom) return -Math.min(box.bottom - space.bottom, Math.max(0, box.top - space.top)) || 0
  if (box.top < space.top) return Math.min(space.top - box.top, space.bottom - box.bottom)
  return 0
}

/**
 * Where the message goes, in a transcript `height` tall: the space over the sheet, or the one under
 * a dialog where it fits whole and that moves it less.
 */
export function placeLift(box: Box, request: LiftRequest, height: number): { shift: number; space: Space } {
  const over = { top: 0, bottom: request.above }
  const under = { top: request.below, bottom: height }
  const shift = shiftInto(box, over)
  if (box.bottom - box.top <= under.bottom - under.top && Math.abs(shiftInto(box, under)) < Math.abs(shift)) {
    return { shift: shiftInto(box, under), space: under }
  }
  return { shift, space: over }
}

/** The part of the message that shows in its space. */
export function liftedRect(box: Box, space: Space): LiftRect | null {
  const top = Math.max(box.top, space.top)
  const height = Math.min(box.bottom, space.bottom) - top
  if (height < MIN_VISIBLE) return null
  return { x: box.left, y: top, width: box.right - box.left, height }
}
