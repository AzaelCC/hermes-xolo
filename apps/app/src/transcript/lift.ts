// Where a held message goes so that the sheet does not cover it (design 0005 §7.1): it stays, or it
// rises by as little as clears the sheet. Pure geometry over the transcript's view.

/** Less of a message than this showing is not worth a hole in the scrim. */
const MIN_VISIBLE = 24

/** A message's lit area, from the top left of the transcript as the document draws it. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** A box as the document says it. */
export interface MessageBox extends Box {
  /** How tall the document was when it measured: a view that has resized is ahead of it. */
  view: number
}

/** Whether the document has caught up with a view this tall. It counts in whole pixels. */
export const measuredIn = (box: MessageBox, height: number) => Math.abs(box.view - height) <= 2

/** What the sheet or dialog leaves of a transcript `height` tall, from its top. */
export interface Room {
  height: number
  /** The free space over the panel ends here. */
  above: number
  /** The free space under it starts here; past the transcript's end when there is none. */
  below: number
}

/**
 * How far the transcript rises. Only ever up: what is clipped at the top of the document cannot be
 * brought back by moving its view. A message that fits comes clear of the panel, a taller one stops
 * when its top reaches the transcript's, and neither leaves a gap under the transcript that shows.
 */
export function liftTravel(box: Box, room: Room): number {
  const end = box.y + box.height
  // Already clear under a dialog.
  if (box.y >= room.below && end <= room.height) return 0
  return Math.max(0, Math.min(end - room.above, box.y, room.height - room.above))
}

/** The part of the message that shows once it has risen by `travel`. */
export function liftedBox(box: Box, room: Room, travel: number): Box | null {
  const under = travel === 0 && box.y >= room.below
  const top = Math.max(box.y - travel, under ? room.below : 0)
  const height = Math.min(box.y - travel + box.height, under ? room.height : room.above) - top
  return height < MIN_VISIBLE ? null : { x: box.x, y: top, width: box.width, height }
}
