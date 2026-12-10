import Svg, { Path } from 'react-native-svg'
import { decorative } from './icons'
import { markPath } from './mark-path'
import { useTheme } from './theme'
import type { ColorRoles } from './tokens'

interface MarkProps {
  color?: keyof ColorRoles
  size?: number
}

/**
 * Xolo's mark, one tinted vector (design 0003 §3.3): the maintainer's xolo head with its stepped
 * fret collar, drawn from `apps/app/assets/mark.svg`. It names nothing on its own; the control
 * that holds it does.
 */
export function Mark({ color = 'textPrimary', size = 24 }: MarkProps) {
  const { colors } = useTheme()

  return (
    <Svg width={size} height={size} viewBox="0 0 136 146" {...decorative}>
      <Path d={markPath} fill={colors[color]} fillRule="evenodd" />
    </Svg>
  )
}
