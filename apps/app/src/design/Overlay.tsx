import { useContext, useEffect, useState, type ReactNode, type RefObject } from 'react'
import {
  Animated, Easing, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View
} from 'react-native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { useDragToDismiss } from './drag-to-dismiss'
import { useReturnFocus, type ViewRef } from './focus'
import { ModalLayer } from './ModalLayer'
import { useStyles, useTheme, type Theme } from './theme'

export type Presentation = 'sheet' | 'dialog'

/** Sheets show as dialogs on a tablet and on desktop (design 0003 §6.8). */
export function usePresentation(): Presentation {
  const { desktop, layout } = useTheme()
  const { width } = useWindowDimensions()
  return desktop || width >= layout.wideBreakpoint ? 'dialog' : 'sheet'
}

interface OverlayProps {
  visible: boolean
  presentation: Presentation
  /** The scrim, the Android back button, Escape and a screen reader's escape gesture. */
  onRequestClose(): void
  /** `alertdialog` for a destructive confirmation (design 0003 §6.8). */
  role?: 'dialog' | 'alertdialog'
  /** The ids of the text that names and describes it, for the web's accessibility tree. */
  labelledBy?: string
  describedBy?: string
  returnFocusTo?: RefObject<ViewRef | null>
  /** Pinned under what scrolls, so a dialog's actions stay in reach at the largest text size. */
  footer?: ReactNode
  /**
   * Shown on the scrim over the panel, above what dims the screen: what the panel is about. It takes
   * the height the panel leaves, and scrolls in it.
   */
  above?: ReactNode
  children: ReactNode
}

/**
 * The surface an action sheet and a dialog stand on: a scrim, and a bottom sheet or a centred card
 * over it. What goes inside is the caller's.
 */
export function Overlay({ visible, returnFocusTo, onRequestClose, ...surface }: OverlayProps) {
  useReturnFocus(visible, returnFocusTo)
  return (
    <ModalLayer visible={visible} onRequestClose={onRequestClose}>
      <Surface onRequestClose={onRequestClose} {...surface} />
    </ModalLayer>
  )
}

function Surface({
  presentation, onRequestClose, role = 'dialog', labelledBy, describedBy, footer, above, children
}: Omit<OverlayProps, 'visible' | 'returnFocusTo'>) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const insets = useContext(SafeAreaInsetsContext)
  const { height } = useWindowDimensions()
  const reveal = useReveal(presentation === 'sheet' ? theme.motion.slow : theme.motion.base, theme.motion.easing)
  const sheet = presentation === 'sheet'
  const drag = useDragToDismiss(onRequestClose, theme.motion.fast)
  const maxHeight = height - (insets?.top ?? 0) - theme.space.xxl

  // The web's accessibility tree gets the dialog; a phone's screen reader reads the header instead.
  const semantics = theme.desktop ? {
    role, 'aria-modal': true, 'aria-labelledby': labelledBy, 'aria-describedby': describedBy
  } : { accessibilityRole: role === 'alertdialog' ? 'alert' as const : undefined }

  const panel = (
    <Animated.View
      {...semantics}
      onAccessibilityEscape={onRequestClose}
      onKeyDown={event => {
        // For a hardware keyboard on native. On the web the layer's capture-phase listener has closed
        // the layer and stopped the key before it gets here.
        if (event.nativeEvent.key === 'Escape') onRequestClose()
      }}
      style={[
        styles.panel, sheet ? styles.sheet : styles.dialog, { maxHeight },
        sheet
          ? { paddingBottom: Math.max(insets?.bottom ?? 0, theme.space.lg), transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }] }
          : { opacity: reveal }
      ]}
    >
      <ScrollView
        bounces={false}
        keyboardShouldPersistTaps="handled"
        style={styles.scroll}
        contentContainerStyle={styles.content}
      >
        {sheet && <View {...drag.handlers} style={styles.handle}><View style={styles.grabber} /></View>}
        {children}
      </ScrollView>
      {footer}
    </Animated.View>
  )

  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.root, sheet ? styles.sheetRoot : styles.dialogRoot]}>
      <Animated.View style={[styles.scrim, { opacity: reveal }]}>
        <Pressable accessible={false} tabIndex={-1} onPress={onRequestClose} style={StyleSheet.absoluteFill} />
      </Animated.View>
      {!!above && (
        // Box-none: a press beside it still reaches the scrim.
        <Animated.View
          pointerEvents="box-none"
          style={[styles.above, sheet ? { marginTop: insets?.top ?? 0 } : styles.aboveDialog, { opacity: reveal }]}
        >
          <ScrollView bounces={false} style={styles.aboveScroll} contentContainerStyle={styles.aboveContent}>
            {/* The scroller covers the scrim here, so beside what it holds it dismisses as the scrim does. */}
            <Pressable
              testID="beside-above" accessible={false} tabIndex={-1} onPress={onRequestClose}
              style={StyleSheet.absoluteFill}
            />
            {above}
          </ScrollView>
        </Animated.View>
      )}
      {sheet ? (
        <Animated.View style={[styles.sheetDrag, { transform: [{ translateY: drag.offset }] }]}>{panel}</Animated.View>
      ) : panel}
    </KeyboardAvoidingView>
  )
}

/** 0 to 1 over `duration`, once, as the layer opens. Zero under reduce motion. */
function useReveal(duration: number, easing: string): Animated.Value {
  const [progress] = useState(() => new Animated.Value(0))
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: 1, duration, easing: bezier(easing), useNativeDriver: Platform.OS !== 'web'
    })
    animation.start()
    return () => animation.stop()
  }, [progress, duration, easing])
  return progress
}

/** The theme's easing is a CSS `cubic-bezier(…)` for the web; React Native wants the four numbers. */
function bezier(css: string): (value: number) => number {
  const [x1, y1, x2, y2] = (/\(([^)]*)\)/.exec(css)?.[1] ?? '').split(',').map(Number)
  return Easing.bezier(x1 ?? 0, y1 ?? 0, x2 ?? 1, y2 ?? 1)
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1 },
  sheetRoot: { justifyContent: 'flex-end' },
  dialogRoot: { justifyContent: 'center', alignItems: 'center', padding: t.space.xl },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: t.colors.scrim },
  panel: { backgroundColor: t.colors.surfaceRaised, boxShadow: t.elevation.overlay },
  sheet: {
    width: '100%', borderTopLeftRadius: t.radius.card, borderTopRightRadius: t.radius.card,
    paddingTop: t.space.sm, paddingHorizontal: t.space.lg
  },
  dialog: { width: '100%', maxWidth: 440, borderRadius: t.radius.card, padding: t.space.xl },
  // A scroller clips what it holds, and the web's focus ring is drawn 4 px outside the control: the
  // scroller takes the room back from the panel's padding so the ring is not cut off.
  scroll: { margin: -t.space.xs, flexShrink: 1 },
  content: { padding: t.space.xs },
  sheetDrag: { width: '100%' },
  above: { width: '100%', flexShrink: 1, minHeight: 0, justifyContent: 'flex-end' },
  aboveDialog: { maxWidth: 440, marginBottom: t.space.md },
  aboveScroll: { flexGrow: 0, flexShrink: 1 },
  aboveContent: { padding: t.space.lg },
  // The grabber is a small mark; the strip around it is what a thumb can take hold of.
  handle: { alignItems: 'center', justifyContent: 'center', minHeight: t.space.xl + t.space.xs, marginTop: -t.space.sm, marginBottom: -t.space.xs },
  grabber: { width: 36, height: 5, borderRadius: t.radius.full, backgroundColor: t.colors.borderQuiet }
})
