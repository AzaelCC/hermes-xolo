import { iconCircles, iconPaths, type IconPathName } from '../../design/icon-paths'

/** An icon of design 0003 §6.11 as inline SVG. Decorative: the control that holds it is named. */
export function Glyph({ name, className = '', size = 16 }: { name: IconPathName; className?: string; size?: number }) {
  const circle = iconCircles[name]
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <path d={iconPaths[name]} />
      {circle && <circle {...circle} />}
    </svg>
  )
}

export function Spinner() {
  return (
    <svg aria-hidden="true" width={16} height={16} viewBox="0 0 24 24" fill="none" strokeWidth={2.4} className="shrink-0 animate-spin">
      <circle cx={12} cy={12} r={8} stroke="var(--xolo-color-border-quiet)" />
      <path d="M12 4a8 8 0 018 8" stroke="var(--xolo-color-text-accent)" strokeLinecap="round" />
    </svg>
  )
}
