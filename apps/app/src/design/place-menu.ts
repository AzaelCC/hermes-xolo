export interface Rect { x: number; y: number; width: number; height: number }
export interface Size { width: number; height: number }

/**
 * Where a menu goes: under its trigger and starting at its edge, or above it when it would run off
 * the bottom, and always inside the window.
 */
export function placeMenu(anchor: Rect, menu: Size, window: Size, gap: number, margin: number): { left: number; top: number } {
  const left = Math.max(margin, Math.min(anchor.x, window.width - menu.width - margin))
  const below = anchor.y + anchor.height + gap
  const fitsBelow = below + menu.height <= window.height - margin
  return { left, top: fitsBelow ? below : Math.max(margin, anchor.y - gap - menu.height) }
}
