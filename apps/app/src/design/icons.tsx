// Spike #3 prototype (second run): the icons the mockups use, as line drawings on a 24-unit grid.
// Decorative: a control that holds one carries the accessible name, never the icon.
import Svg, { Circle, Path } from 'react-native-svg'

export type IconName =
  | 'back' | 'more' | 'send' | 'plus' | 'chevronDown' | 'chevronRight' | 'search' | 'settings'
  | 'file' | 'terminal' | 'pencil' | 'check' | 'step'

interface IconProps {
  name: IconName
  /** Optional only so Uniwind can supply it from a class (variant B); variant A always passes it. */
  color?: string
  size?: number
  strokeWidth?: number
}

export function Icon({ name, color = '#000000', size = 20, strokeWidth = 1.8 }: IconProps) {
  const stroke = { stroke: color, strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false} importantForAccessibility="no">
      {name === 'back' && <Path d="M15 5l-7 7 7 7" {...stroke} />}
      {name === 'more' && [5, 12, 19].map(x => <Circle key={x} cx={x} cy={12} r={1.7} fill={color} />)}
      {name === 'send' && <Path d="M12 19V5M6 11l6-6 6 6" {...stroke} />}
      {name === 'plus' && <Path d="M12 5v14M5 12h14" {...stroke} />}
      {name === 'chevronDown' && <Path d="M6 9l6 6 6-6" {...stroke} />}
      {name === 'chevronRight' && <Path d="M9 6l6 6-6 6" {...stroke} />}
      {name === 'search' && <><Circle cx={10.5} cy={10.5} r={6.5} {...stroke} /><Path d="M15.5 15.5L20 20" {...stroke} /></>}
      {name === 'settings' && <><Circle cx={12} cy={12} r={3} {...stroke} /><Path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1" {...stroke} /></>}
      {name === 'file' && <Path d="M6 2.5h7.5l4.5 4.5v14.5H6zM13.5 2.5V7H18" {...stroke} />}
      {name === 'terminal' && <Path d="M4 6l5 6-5 6M12 18h8" {...stroke} />}
      {name === 'pencil' && <Path d="M15.5 4l4.5 4.5L9 19.5H4.5V15z" {...stroke} />}
      {name === 'check' && <Path d="M5 12.5l4.5 4.5L19 7" {...stroke} />}
      {name === 'step' && <Path d="M3 20h5v-5h5v-5h5V5" {...stroke} />}
    </Svg>
  )
}

/** The stepped fret (xicalcoliuhqui): Xolo's one motif, used only to say the agent is busy or waiting. */
export function Fret({ color, units = 3 }: { color: string; units?: number }) {
  let d = ''
  for (let i = 0; i < units; i++) {
    const x = i * 16
    d += `M${x} 9.5H${x + 16}M${x + 3} 9.5V7H${x + 5}V4.5H${x + 7}V1.5H${x + 15}V7H${x + 10.5}V4.5`
  }
  return (
    <Svg width={units * 16} height={11} viewBox={`0 0 ${units * 16} 11`} accessible={false} importantForAccessibility="no">
      <Path d={d} stroke={color} strokeWidth={1.25} fill="none" />
    </Svg>
  )
}
