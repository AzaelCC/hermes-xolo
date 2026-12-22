import Svg, { Circle, Path } from 'react-native-svg'
import { useTheme } from './theme'
import type { ColorRoles } from './tokens'

const paths = {
  back: 'M15 5l-7 7 7 7',
  send: 'M12 19V5M6 11l6-6 6 6',
  plus: 'M12 5v14M5 12h14',
  chevronDown: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  search: 'M15.5 15.5L20 20',
  settings: 'M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1',
  file: 'M6 2.5h7.5l4.5 4.5v14.5H6zM13.5 2.5V7H18',
  terminal: 'M4 6l5 6-5 6M12 18h8',
  pencil: 'M15.5 4l4.5 4.5L9 19.5H4.5V15z',
  check: 'M5 12.5l4.5 4.5L19 7',
  step: 'M3 20h5v-5h5v-5h5V5',
  alert: 'M12 7.5v5M12 16.5v.1',
  archive: 'M4.5 4h15A1.5 1.5 0 0121 5.5v2A1.5 1.5 0 0119.5 9h-15A1.5 1.5 0 013 7.5v-2A1.5 1.5 0 014.5 4zM5 9v10h14V9M10 13h4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  warning: 'M12 4l9 16H3zM12 10v4M12 17v.5'
} as const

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
      {name === 'search' && <Circle cx={10.5} cy={10.5} r={6.5} {...stroke} />}
      {name === 'settings' && <Circle cx={12} cy={12} r={3} {...stroke} />}
      {name === 'alert' && <Circle cx={12} cy={12} r={9} {...stroke} />}
    </Svg>
  )
}

const fretPath = [0, 16, 32].map(x =>
  `M${x + 3} 9.5V7H${x + 5}V4.5H${x + 7}V1.5H${x + 15}V7H${x + 10.5}V4.5`
).join('')

/** The stepped fret (xicalcoliuhqui), used when the agent is busy or waiting. */
export function Fret() {
  const { colors } = useTheme()
  return (
    <Svg width={48} height={11} viewBox="0 0 48 11" {...decorative}>
      <Path d={`M0 9.5H48${fretPath}`} stroke={colors.accentFill} strokeWidth={1.25} fill="none" />
    </Svg>
  )
}
