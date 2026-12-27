// Where the message a sheet is about goes (design 0005 §7.1): it stays where it is, or its content
// moves by as little as clears the sheet. Pure geometry over the scroller's viewport.

/** Room a reply's text takes around itself once lifted; a bubble has its own. */
export const LIFT_PADDING = 8
/** Less of a message than this showing is not worth a hole in the scrim. */
const MIN_VISIBLE = 24

export interface LiftRequest {
  id: string
  /** The lowest the message may reach, from the top of the transcript: the sheet is under it. */
  bottom: number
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

/**
 * How far down the content moves (negative is up). A message that fits comes wholly into the free
 * space; a taller one moves only until it fills it.
 */
export function liftShift(box: Box, bottom: number): number {
  if (box.bottom > bottom) return -Math.min(box.bottom - bottom, Math.max(0, box.top)) || 0
  if (box.top < 0) return Math.min(-box.top, bottom - box.bottom)
  return 0
}

/** The part of the message that shows between the top of the transcript and the sheet. */
export function liftedRect(box: Box, bottom: number): LiftRect | null {
  const top = Math.max(box.top, 0)
  const height = Math.min(box.bottom, bottom) - top
  if (height < MIN_VISIBLE) return null
  return { x: box.left, y: top, width: box.right - box.left, height }
}
