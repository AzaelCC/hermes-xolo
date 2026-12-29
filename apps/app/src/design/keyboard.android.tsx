// The composer and what is above it move with Android's keyboard frame by frame (design 0003 §4.8,
// ADR 0016). The body keeps its size: resizing the transcript's WebView on each frame left it frames
// behind. So the footer moves over it, and the body's content moves or makes room by itself.
import { createContext, useContext, useMemo, useState, type PropsWithChildren, type ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import {
  KeyboardController, KeyboardProvider, useKeyboardHandler, useReanimatedKeyboardAnimation
} from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle, useDerivedValue } from 'react-native-reanimated'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import type { KeyboardCover } from './keyboard-cover'

export function KeyboardRoot({ children }: PropsWithChildren) {
  return <KeyboardProvider>{children}</KeyboardProvider>
}

const CoverContext = createContext<KeyboardCover | undefined>(undefined)

export function useKeyboardCover(): KeyboardCover | undefined {
  return useContext(CoverContext)
}

interface KeyboardDockProps {
  top: number
  style: StyleProp<ViewStyle>
  body: ReactNode
  footerStyle: StyleProp<ViewStyle>
  footer: ReactNode
}

export function KeyboardDock({ style, body, footerStyle, footer }: KeyboardDockProps) {
  // The keyboard's height counts from the window's edge; the screen ends above the bottom inset.
  const inset = useContext(SafeAreaInsetsContext)?.bottom ?? 0
  const { height } = useReanimatedKeyboardAnimation()
  const cover = useDerivedValue(() => Math.max(0, -height.value - inset), [inset])
  const [target, setTarget] = useState(() => ({
    height: Math.max(0, (KeyboardController.state()?.height ?? 0) - inset), moving: false
  }))
  useKeyboardHandler({
    onStart: event => {
      'worklet'
      scheduleOnRN(setTarget, { height: Math.max(0, event.height - inset), moving: true })
    },
    onEnd: event => {
      'worklet'
      scheduleOnRN(setTarget, { height: Math.max(0, event.height - inset), moving: false })
    }
  }, [inset])
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: -cover.value }] }))
  const covering = useMemo(() => ({ cover, ...target }), [cover, target])

  return (
    <CoverContext value={covering}>
      <View style={style}>
        {body}
        <Animated.View style={[footerStyle, lifted]}>{footer}</Animated.View>
      </View>
    </CoverContext>
  )
}

export function KeyboardLifted({ style, children }: PropsWithChildren<{ style: StyleProp<ViewStyle> }>) {
  const keyboard = useKeyboardCover()
  const lifted = useAnimatedStyle(() => ({
    transform: [{ translateY: keyboard ? -keyboard.cover.value : 0 }]
  }))
  return <Animated.View style={[style, lifted]}>{children}</Animated.View>
}

export function KeyboardInset({ children }: PropsWithChildren) {
  const keyboard = useKeyboardCover()
  const padded = useAnimatedStyle(() => ({ paddingBottom: keyboard ? keyboard.cover.value : 0 }))
  return <Animated.View style={[styles.fill, padded]}>{children}</Animated.View>
}

const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 } })
