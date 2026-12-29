import { elevation } from '../../design/tokens'
import { Glyph } from './glyph'

/** The round button that floats above the composer while the user is scrolled up (§6.13). */
export function JumpToLatest({ onPress, above = 0 }: {
  onPress(): void
  /** How much of the viewport's foot is out of sight, under the keyboard and the activity bar. */
  above?: number | undefined
}) {
  return (
    // Of no height, so it stays at the bottom of the viewport without adding to what scrolls.
    <div className="sticky h-0 w-full flex-none" style={{ bottom: above }}>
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
