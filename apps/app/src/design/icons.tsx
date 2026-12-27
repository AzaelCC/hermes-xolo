import Svg, { Circle, Path } from 'react-native-svg'
import { fretBase, fretSteps } from './fret-path'
import { iconCircles, iconPaths as paths } from './icon-paths'
import { useTheme } from './theme'
import type { ColorRoles } from './tokens'

export type IconName = keyof typeof paths | 'more'

interface IconProps {
  name: IconName
  color?: keyof ColorRoles
  size?: number
}

/** A drawing carries no text: the control that holds it carries the accessible name. */
export const decorative = {
  accessible: false,
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants'
} as const

/** The control that holds a glyph carries its accessible name. */
export function Icon({ name, color = 'textPrimary', size = 20 }: IconProps) {
  const { colors } = useTheme()
  const ink = colors[color]
  const stroke = { stroke: ink, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" {...decorative}>
      {name === 'more'
        ? [5, 12, 19].map(x => <Circle key={x} cx={x} cy={12} r={1.7} fill={ink} />)
        : <Path d={paths[name]} {...stroke} />}
      {name !== 'more' && iconCircles[name] && <Circle {...iconCircles[name]} {...stroke} />}
    </Svg>
  )
}

/** The stepped fret (xicalcoliuhqui), used when the agent is busy or waiting. */
export function Fret() {
  const { colors } = useTheme()
  return (
    <Svg width={48} height={11} viewBox="0 0 48 11" {...decorative}>
      <Path d={`${fretBase}${fretSteps.join('')}`} stroke={colors.accentFill} strokeWidth={1.25} fill="none" />
    </Svg>
  )
}
