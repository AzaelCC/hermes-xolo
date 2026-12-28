import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withRepeat,
  withSequence, withTiming
} from 'react-native-reanimated'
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

const FRET = { width: 48, height: 11 }
const DIMMED = 0.35

function FretShape({ d }: { d: string }) {
  const { colors } = useTheme()
  return (
    <Svg {...FRET} viewBox="0 0 48 11">
      <Path d={d} stroke={colors.accentFill} strokeWidth={1.25} fill="none" />
    </Svg>
  )
}

/** One step, dimming in its turn. A view, so that only its opacity is drawn again. */
function FretStep({ d, delay, beat }: { d: string; delay: number; beat: number }) {
  const opacity = useSharedValue(1)
  useEffect(() => {
    if (beat === 0) return
    // Down and up again in six beats. Our theme decides about reduce motion, not Reanimated.
    const half = { duration: beat * 3, easing: Easing.inOut(Easing.ease), reduceMotion: ReduceMotion.Never }
    opacity.value = withDelay(delay, withRepeat(
      withSequence(withTiming(DIMMED, half), withTiming(1, half)), -1, false, undefined, ReduceMotion.Never
    ), ReduceMotion.Never)
    return () => {
      cancelAnimation(opacity)
      opacity.value = 1
    }
  }, [beat, delay, opacity])
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      <FretShape d={d} />
    </Animated.View>
  )
}

/**
 * The stepped fret (xicalcoliuhqui), used when the agent is busy or waiting. Its steps dim one after
 * another, and are still under reduce motion (design 0003 §4.8, Loops).
 */
export function Fret() {
  const { motion } = useTheme()
  const beat = motion.duration('slow', 'move')
  return (
    <View style={FRET} {...decorative}>
      <FretShape d={fretBase} />
      {fretSteps.map((step, index) => <FretStep key={step} d={step} delay={index * beat} beat={beat} />)}
    </View>
  )
}
