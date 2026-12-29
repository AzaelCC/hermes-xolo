import { memo, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import {
  Animated, Easing, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View,
  type LayoutChangeEvent
} from 'react-native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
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

/** A part of the screen the scrim leaves lit, in window coordinates. */
export interface Spotlight {
  x: number
  y: number
  width: number
  height: number
  radius: number
  /** How far below this it starts, to arrive as the layer does: its owner moves it by `progress`. */
  travel?: number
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
   * What the panel is about, left lit: design 0005 §7.1's message. Null while its place is still
   * being worked out, which holds the layer back so that nothing is dimmed and then lit.
   */
  spotlight?: Spotlight | null
  /**
   * The layer's way in, 0 to 1, owned by the caller so that it can move with the layer. The layer
   * then also leaves the way it came, rather than at once.
   */
  progress?: Animated.Value
  /** A layer with `progress` has left the screen. */
  onClosed?(): void
  /**
   * A finger caught a sheet on its way out and left it without throwing it away: the caller shows it
   * again, and it goes back from where it is. Without this it carries on out.
   */
  onReopen?(): void
  /** Where the panel's top and bottom edges come to rest, in window coordinates. */
  onPanelPlaced?(top: number, bottom: number): void
  children: ReactNode
}

/**
 * The surface an action sheet and a dialog stand on: a scrim, and a bottom sheet or a centred card
 * over it. What goes inside is the caller's.
 */
export function Overlay({ visible, returnFocusTo, onRequestClose, onClosed, ...surface }: OverlayProps) {
  // Whether the layer is still on screen: one with a way out stays until it has taken it.
  const [shown, setShown] = useState(visible)
  if (visible && !shown) setShown(true)
  if (!visible && shown && surface.progress === undefined) setShown(false)
  useReturnFocus(shown, returnFocusTo)
  return (
    <ModalLayer visible={shown} onRequestClose={onRequestClose}>
      <Surface
        onRequestClose={onRequestClose}
        closing={!visible}
        onClosed={() => {
          setShown(false)
          onClosed?.()
        }}
        {...surface}
      />
    </ModalLayer>
  )
}

function Surface({
  presentation, onRequestClose, role = 'dialog', labelledBy, describedBy, footer, spotlight, progress,
  onPanelPlaced, closing, onClosed, onReopen, children
}: Omit<OverlayProps, 'visible' | 'returnFocusTo'> & { closing: boolean }) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const insets = useContext(SafeAreaInsetsContext)
  const { height } = useWindowDimensions()
  const sheet = presentation === 'sheet'
  // Whether the panel's place is final: see where it is reported, below.
  const [settled, setSettled] = useState(false)
  // A sheet that something moves with slides by its own height, to set off with it.
  const coupled = sheet && progress !== undefined
  // A finger holds the sheet: its way in or out stops where it is.
  const [held, setHeld] = useState(false)
  // How far below its resting place it was when taken.
  const below = useRef(0)
  // Under reduce motion a sheet fades where it stands (design 0003 §4.8).
  const slides = sheet && !theme.reduceMotion
  const { reveal, open } = useReveal({
    value: progress,
    duration: theme.motion.duration(sheet ? 'travel' : 'base', 'fade'),
    easing: theme.motion.easing,
    ready: spotlight !== null && (!coupled || settled),
    closing,
    held,
    onClosed
  })
  const drag = useDragToDismiss(onRequestClose, theme.motion.duration('quick', 'move'), {
    grab() {
      setHeld(true)
      below.current = 0
      if (slides) reveal.stopAnimation(value => { below.current = from * (1 - value) })
    },
    below: () => below.current,
    letGo(turnBack) {
      setHeld(false)
      if (turnBack && closing) onReopen?.()
    }
  })
  const maxHeight = height - (insets?.top ?? 0) - theme.space.xxl
  const [placed, setPlaced] = useState<{ y: number; height: number }>()
  // A panel as far down as its own height is under the screen only where it has its final place:
  // Android's first layout stands it higher, and it would show there. So until the way in starts it
  // waits the window's height down, and a sheet that nothing moves with always comes from there.
  const [started, setStarted] = useState(false)
  if (coupled && open && !started) setStarted(true)
  const from = started && placed !== undefined ? placed.height : height
  // A drag's spring back would carry a sheet that is leaving up again.
  useEffect(() => {
    if (closing) drag.offset.stopAnimation()
  }, [closing, drag.offset])

  // The web's accessibility tree gets the dialog; a phone's screen reader reads the header instead.
  const semantics = theme.desktop ? {
    role, 'aria-modal': true, 'aria-labelledby': labelledBy, 'aria-describedby': describedBy
  } : { accessibilityRole: role === 'alertdialog' ? 'alert' as const : undefined }

  const panelAt = ({ nativeEvent: { layout: { y, height: h } } }: LayoutChangeEvent) => setPlaced({ y, height: h })
  const panel = (
    <Animated.View
      {...semantics}
      // A sheet's panel sits in the view a drag moves, which is what says where it is.
      onLayout={sheet ? undefined : panelAt}
      onAccessibilityEscape={onRequestClose}
      onKeyDown={event => {
        // For a hardware keyboard on native. On the web the layer's capture-phase listener has closed
        // the layer and stopped the key before it gets here.
        if (event.nativeEvent.key === 'Escape') onRequestClose()
      }}
      style={[
        styles.panel, sheet ? styles.sheet : styles.dialog, { maxHeight },
        sheet && Platform.OS === 'android' ? styles.raised : styles.shadow,
        sheet && { paddingBottom: Math.max(insets?.bottom ?? 0, theme.space.lg) },
        slides
          ? { transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }] }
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
        {/* Leaving, its actions take no more presses: one would run twice. The grabber still does. */}
        <View pointerEvents={closing ? 'none' : 'auto'}>{children}</View>
      </ScrollView>
      {footer}
    </Animated.View>
  )

  // Where this layer and its panel are. A spotlight is given, and the panel's top reported, in the
  // window's coordinates, which the caller shares with what it measured outside the layer.
  const layer = useRef<ViewRef>(null)
  const [frame, setFrame] = useState<{ x: number; y: number; width: number; height: number }>()
  const measure = () => layer.current?.measureInWindow((x, y, w, h) => setFrame({ x, y, width: w, height: h }))
  const report = useRef(onPanelPlaced)
  report.current = onPanelPlaced
  const top = frame === undefined || placed === undefined ? undefined : frame.y + placed.y
  const bottom = top === undefined || placed === undefined ? undefined : top + placed.height
  // Android lays a new modal out without the navigation bar's room first, then over the whole
  // window: a sheet is where it will be once it stands on the window's bottom edge. A panel placed in
  // that first layout would move what is under it twice.
  const reach = sheet ? bottom : frame && frame.y + frame.height
  const whole = reach !== undefined && reach >= height - 1
  useEffect(() => {
    if (top === undefined || bottom === undefined) return
    const settle = () => {
      setSettled(true)
      report.current?.(top, bottom)
    }
    if (whole) {
      settle()
      return
    }
    const timer = setTimeout(settle, PART_LAYOUT_WAIT_MS)
    return () => clearTimeout(timer)
  }, [top, bottom, whole])

  const travel = spotlight?.travel ?? 0
  const hole = spotlight && frame && {
    ...spotlight, x: spotlight.x - frame.x, y: spotlight.y - frame.y
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      // Leaving, only a sheet's own parts answer: see them for which.
      pointerEvents={!closing ? 'auto' : sheet ? 'box-none' : 'none'}
      style={[styles.root, sheet ? styles.sheetRoot : styles.dialogRoot]}
    >
      <View ref={layer} collapsable={false} onLayout={measure} pointerEvents="none" style={StyleSheet.absoluteFill} />
      <Animated.View
        pointerEvents={closing ? 'none' : 'auto'}
        style={[styles.scrim, hole && styles.scrimAroundHole, { opacity: reveal }]}
      >
        {hole && frame && (
          // Drawn where the hole ends up, and taller by the way it has to go, so that the scrim still
          // covers the top of the screen while it is on its way.
          <Animated.View
            testID="spotlight-travel"
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, {
              top: -travel,
              transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [slides || !sheet ? travel : 0, 0] }) }]
            }]}
          >
            <ScrimAroundHole
              width={frame.width}
              height={frame.height + travel}
              d={around(frame.width, frame.height + travel, { ...hole, y: hole.y + travel })}
              fill={theme.colors.scrim}
            />
            <View
              testID="spotlight"
              style={[styles.spotlight, Platform.OS !== 'android' && styles.shadow, {
                left: hole.x, top: hole.y + travel, width: hole.width, height: hole.height, borderRadius: hole.radius
              }]}
            />
          </Animated.View>
        )}
        <Pressable accessible={false} tabIndex={-1} onPress={onRequestClose} style={StyleSheet.absoluteFill} />
      </Animated.View>
      {sheet ? (
        <Animated.View
          onLayout={panelAt}
          style={[styles.sheetDrag, { transform: [{ translateY: drag.offset }] }]}
        >
          {panel}
        </Animated.View>
      ) : panel}
    </KeyboardAvoidingView>
  )
}

/**
 * Android draws an SVG into a bitmap the size of the view, again each time it renders: some 30 ms
 * here. So it renders only when the hole itself changes, and not as the sheet starts to leave.
 */
const ScrimAroundHole = memo(function ScrimPath({ width, height, d, fill }: {
  width: number
  height: number
  d: string
  fill: string
}) {
  return (
    <Svg width={width} height={height}>
      <Path testID="scrim-hole" d={d} fill={fill} fillRule="evenodd" />
    </Svg>
  )
})

/** A path over the whole layer and round the hole; filled even-odd, it leaves the hole clear. */
function around(width: number, height: number, hole: Spotlight): string {
  const { x, y, width: w, height: h } = hole
  const r = Math.min(hole.radius, w / 2, h / 2)
  const arc = (toX: number, toY: number) => `A${r} ${r} 0 0 1 ${toX} ${toY}`
  return `M0 0H${width}V${height}H0Z` +
    `M${x + r} ${y}H${x + w - r}${arc(x + w, y + r)}V${y + h - r}${arc(x + w - r, y + h)}` +
    `H${x + r}${arc(x, y + h - r)}V${y + r}${arc(x + r, y)}Z`
}

/** How long a layer that stops short of the window is given to grow before its panel is taken as placed. */
const PART_LAYOUT_WAIT_MS = 300

/** How long a layer waits to be told where its spotlight is before it opens without one. */
const SPOTLIGHT_WAIT_MS = 500

/**
 * What moves with the layer is in the window under it, which lags while the layer's own window is
 * still coming up. A short wait lets both draw their first frame of the way together.
 */
const COUPLED_DELAY_MS = 64

/**
 * 0 to 1 over `duration` as the layer opens, once it is ready, and back as it closes. While a finger
 * holds the panel it stays where it is.
 */
function useReveal({ value, duration, easing, ready, closing, held, onClosed }: {
  value: Animated.Value | undefined
  duration: number
  easing: string
  ready: boolean
  closing: boolean
  held: boolean
  onClosed?: (() => void) | undefined
}): { reveal: Animated.Value; open: boolean } {
  const [own] = useState(() => new Animated.Value(0))
  const progress = value ?? own
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    if (ready) return
    const timer = setTimeout(() => setWaited(true), SPOTLIGHT_WAIT_MS)
    return () => clearTimeout(timer)
  }, [ready])
  const done = useRef(onClosed)
  done.current = onClosed
  const open = ready || waited
  // Taken by a finger once: from then on it sets off at once, from where it is.
  const taken = useRef(false)
  useEffect(() => {
    if (held) {
      // The last run's cleanup has stopped the way it was on.
      taken.current = true
      return
    }
    if (!open && !closing) return
    const animation = Animated.timing(progress, {
      toValue: closing ? 0 : 1, duration, easing: bezier(easing), useNativeDriver: Platform.OS !== 'web',
      delay: !closing && value !== undefined && !taken.current ? COUPLED_DELAY_MS : 0
    })
    animation.start(({ finished }) => {
      if (finished && closing) done.current?.()
    })
    return () => animation.stop()
  }, [progress, value, duration, easing, open, closing, held])
  return { reveal: progress, open }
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
  panel: { backgroundColor: t.colors.surfaceRaised },
  shadow: { boxShadow: t.elevation.overlay },
  // Android blurs a box shadow again on every frame its view moves, which misses §4.8's frame
  // check: there a sheet casts the platform's own shadow.
  raised: { elevation: t.elevation.overlayAndroid },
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
  // The scrim is then drawn round the hole.
  scrimAroundHole: { backgroundColor: 'transparent' },
  // Android gives it no shadow: there is no depth to cast one from a view with nothing on it.
  spotlight: { position: 'absolute' },
  // The grabber is a small mark; the strip around it is what a thumb can take hold of.
  handle: { alignItems: 'center', justifyContent: 'center', minHeight: t.space.xl + t.space.xs, marginTop: -t.space.sm, marginBottom: -t.space.xs },
  grabber: { width: 36, height: 5, borderRadius: t.radius.full, backgroundColor: t.colors.borderQuiet }
})
