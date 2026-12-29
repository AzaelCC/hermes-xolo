// The page stack on iOS and the web: the native one, whose swipe back already follows the finger.
// Android draws its own, in `page-stack.android.tsx` (ADR 0015).
import { Stack } from 'expo-router'
import { useWindowDimensions } from 'react-native'
import { useTheme } from '../design'

export function PageStack() {
  const { layout, motion, reduceMotion } = useTheme()
  const wide = useWindowDimensions().width >= layout.wideBreakpoint
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        ...(wide ? { animation: 'none' }
          // Nothing slides, under the finger either: the swipe back drives the same fade.
          : reduceMotion ? {
              animation: 'fade', animationDuration: motion.duration('fast', 'fade'), animationMatchesGesture: true
            }
            : { animation: 'default' })
      }}
    />
  )
}
