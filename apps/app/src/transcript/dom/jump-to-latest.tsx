import { elevation } from '../../design/tokens'
import { Glyph } from './glyph'

/** The round button that floats above the composer while the user is scrolled up (§6.13). */
export function JumpToLatest({ onPress, shown = true, fades = false, lift = 0 }: {
  onPress(): void
  shown?: boolean
  /** THROWAWAY (#193): stays mounted and fades, above `lift` px of activity bar. */
  fades?: boolean
  lift?: number
}) {
  return (
    // Of no height, so it stays at the bottom of the viewport without adding to what scrolls.
    <div
      className={`sticky bottom-0 h-0 w-full flex-none ${fades ? `xolo-jump ${shown ? '' : 'xolo-jump-off'}` : ''}`}
      style={lift ? { bottom: lift } : undefined}
    >
      <button
        type="button"
        aria-label="Jump to latest"
        onClick={onPress}
        className="absolute bottom-3 left-1/2 flex h-10 w-10 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border border-hairline bg-raised p-0"
        style={{ boxShadow: elevation.overlay }}
      >
        <Glyph name="arrowDown" />
      </button>
    </div>
  )
}
