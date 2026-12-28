// Throwaway prototype for #193: keeps the composer, and the transcript above it, on the keyboard's
// edge frame by frame. The heights change on the UI thread, so the transcript's WebView is resized
// with every frame and its own observer keeps it pinned to the end. A footer that changes height
// (the activity bar) is plain layout inside, so it needs nothing here.
import type { PropsWithChildren } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

export function KeyboardAttached({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  // Both true: the app is already edge to edge, and the hook must not move the root itself.
  const keyboard = useAnimatedKeyboard({
    isStatusBarTranslucentAndroid: true, isNavigationBarTranslucentAndroid: true
  })
  // The keyboard's height counts from the window's edge; the screen already ends above the inset.
  const { bottom } = useSafeAreaInsets()
  const lifted = useAnimatedStyle(() => ({
    paddingBottom: Math.max(0, keyboard.height.value - bottom)
  }), [bottom])
  return <Animated.View style={[style, lifted]}>{children}</Animated.View>
}
