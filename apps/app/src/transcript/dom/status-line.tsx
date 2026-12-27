import { fretBase, fretSteps } from '../../design/fret-path'
import type { TurnItem } from '../model'
import { formatDuration } from './tool-view'
import { useElapsed } from './use-elapsed'

function Fret() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={48}
      height={11}
      viewBox="0 0 48 11"
      fill="none"
      stroke="var(--xolo-color-accent-fill)"
      strokeWidth={1.25}
      className="xolo-fret shrink-0"
    >
      <path d={fretBase} />
      {fretSteps.map(step => <path key={step} d={step} className="xolo-fret-step" />)}
    </svg>
  )
}

/** What a running turn is doing (design 0005 §6.11). */
export function StatusLine({ turn }: { turn: TurnItem }) {
  const elapsed = useElapsed(turn.startedAt, true)
  return (
    <div role="status" className="flex items-start gap-2.5 text-small text-tertiary">
      {/* Beside the first line when a long status or a large text size wraps it. */}
      <span className="flex h-[1lh] shrink-0 items-center">
        <Fret />
      </span>
      <p className="min-w-0">
        Working
        {/* Hidden from screen readers, so that a tick is not a change to announce (§10). */}
        {elapsed !== undefined && <span aria-hidden="true"> · {formatDuration(elapsed)}</span>}
        {turn.status?.text && <span> · {turn.status.text}</span>}
      </p>
    </div>
  )
}
