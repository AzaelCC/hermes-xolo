import { type PropsWithChildren, type ReactNode } from 'react'
import { KeyboardAvoidingView, View, type StyleProp, type ViewStyle } from 'react-native'
import type { KeyboardCover } from './keyboard-cover'

// iOS moves with its keyboard through KeyboardAvoidingView, and the web has none to make room for.
// Android's side is in keyboard.android.tsx.

/** Around the app: what follows the keyboard needs it. */
export function KeyboardRoot({ children }: PropsWithChildren) {
  return children
}

interface KeyboardDockProps {
  /** How far down the window the dock's screen starts. */
  top: number
  style: StyleProp<ViewStyle>
  body: ReactNode
  /** Drawn behind the footer where it moves over the body. */
  footerStyle: StyleProp<ViewStyle>
  footer: ReactNode
}

/** A body with a footer under it, kept above the keyboard. */
export function KeyboardDock({ top, style, body, footer }: KeyboardDockProps) {
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={top} style={style}>
      {body}
      {footer}
    </KeyboardAvoidingView>
  )
}

/**
 * What a dock's body needs to stay above the keyboard by itself; undefined where the dock resizes
 * the body for it.
 */
export function useKeyboardCover(): KeyboardCover | undefined {
  return undefined
}

/** Content of a dock's body that stands on the footer, and rides up with it. */
export function KeyboardLifted({ style, children }: PropsWithChildren<{ style: StyleProp<ViewStyle> }>) {
  return <View style={style}>{children}</View>
}

/** A scrolling body of a dock, which gives the keyboard its room. */
export function KeyboardInset({ children }: PropsWithChildren) {
  return children
}
