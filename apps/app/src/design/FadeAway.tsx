// What stands over content until that content is there: placeholder rows, mostly (design 0003
// §4.8, Loading). Opaque, so fading it out is the content fading in over it.
import { useEffect, useState, type PropsWithChildren } from 'react'
import { Animated, Easing, Platform, type StyleProp, type ViewStyle } from 'react-native'
import { bezierPoints } from './easing'
import { useTheme } from './theme'

interface FadeAwayProps {
  shown: boolean
  style: StyleProp<ViewStyle>
}

/** Shows its children at once, and fades them out in `fast` when `shown` ends. */
export function FadeAway({ shown, style, children }: PropsWithChildren<FadeAwayProps>) {
  const { motion } = useTheme()
  const duration = motion.duration('fast', 'fade')
  const [opacity, setOpacity] = useState(() => new Animated.Value(1))
  const [mounted, setMounted] = useState(shown)
  // A new value for a new showing: the faded one would draw its first frame unseen.
  if (shown && !mounted) {
    setMounted(true)
    setOpacity(new Animated.Value(1))
  }

  useEffect(() => {
    if (shown) {
      opacity.setValue(1)
      return
    }
    const fade = Animated.timing(opacity, {
      toValue: 0, duration, easing: Easing.bezier(...bezierPoints(motion.easing)),
      useNativeDriver: Platform.OS !== 'web'
    })
    fade.start(({ finished }) => {
      if (finished) setMounted(false)
    })
    return () => fade.stop()
  }, [shown, opacity, duration, motion.easing])

  if (!mounted) return null
  return (
    <Animated.View
      // On its way out it is only paint: touches and screen readers reach what is under it.
      aria-hidden={!shown}
      style={[style, { opacity }, !shown && { pointerEvents: 'none' }]}
    >
      {children}
    </Animated.View>
  )
}
