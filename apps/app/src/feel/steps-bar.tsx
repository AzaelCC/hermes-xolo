// THROWAWAY (#193): the activity bar over the composer while a turn runs.
import { useEffect, useState } from 'react'
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useStyles, useTheme, type Theme } from '../design'
import { fretBase, fretSteps } from '../design/fret-path'
import { formatDuration } from '../transcript/duration'
import type { TurnItem } from '../transcript/model'
import { activityLabel, BAR_MIN_HEIGHT } from './steps'

const EASE = Easing.bezier(0.2, 0, 0, 1)
/** The shortest time a label stays, so that quick steps do not flicker. */
const HOLD_MS = 450
const FRET = { width: 48, height: 11 }

function Fret({ still }: { still: boolean }) {
  const theme = useTheme()
  const [values] = useState(() => fretSteps.map(() => new Animated.Value(1)))
  useEffect(() => {
    if (still) return
    const loops = values.map((value, index) => Animated.sequence([
      Animated.delay(index * 300),
      Animated.loop(Animated.sequence([
        Animated.timing(value, { toValue: 0.35, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(value, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true })
      ]))
    ]))
    for (const loop of loops) loop.start()
    return () => { for (const loop of loops) loop.stop() }
  }, [still, values])
  const draw = (d: string) => (
    <Svg {...FRET} viewBox="0 0 48 11" fill="none" stroke={theme.colors.accentFill} strokeWidth={1.25}>
      <Path d={d} />
    </Svg>
  )
  return (
    <View style={FRET} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {draw(fretBase)}
      {fretSteps.map((step, index) => (
        <Animated.View key={step} style={[StyleSheet.absoluteFill, { opacity: values[index]! }]}>
          {draw(step)}
        </Animated.View>
      ))}
    </View>
  )
}

/** The label of now; the old one fades out, then the new one slides up. */
function Label({ text, reduce }: { text: string; reduce: boolean }) {
  const styles = useStyles(makeStyles)
  const [shown, setShown] = useState(() => ({ text, previous: '', at: Date.now() }))
  const [progress] = useState(() => new Animated.Value(1))
  useEffect(() => {
    if (text === shown.text) return
    const timer = setTimeout(() => {
      progress.setValue(0)
      setShown({ text, previous: shown.text, at: Date.now() })
    }, Math.max(0, shown.at + HOLD_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [progress, shown, text])
  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1, duration: reduce ? 100 : 150, easing: EASE, useNativeDriver: true
    }).start()
  }, [progress, reduce, shown])
  const rise = (from: number, to: number) =>
    reduce ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [from, to] })
  return (
    <View style={styles.labels}>
      <Animated.Text
        numberOfLines={1}
        style={[styles.label, {
          // In sequence, so that two labels are never legible on top of each other.
          opacity: progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 0, 1] }),
          transform: [{ translateY: rise(10, 0) }]
        }]}
      >
        {shown.text}
      </Animated.Text>
      {shown.previous !== '' && (
        <Animated.Text
          numberOfLines={1}
          accessibilityElementsHidden
          importantForAccessibility="no"
          aria-hidden
          style={[styles.label, styles.previous, {
            opacity: progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [1, 0, 0] }),
            transform: [{ translateY: rise(0, -10) }]
          }]}
        >
          {shown.previous}
        </Animated.Text>
      )}
    </View>
  )
}

function Elapsed({ since }: { since: number | undefined }) {
  const styles = useStyles(makeStyles)
  const [mounted] = useState(Date.now)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [])
  return (
    // A tick is not a change to announce.
    <Text aria-hidden accessibilityElementsHidden importantForAccessibility="no" style={styles.elapsed}>
      {formatDuration(Math.max(0, (now - (since ?? mounted)) / 1000))}
    </Text>
  )
}

interface ActivityBarProps {
  active: { turn: TurnItem | undefined } | undefined
  reduce: boolean
  /** Absent where the bar opens nothing. */
  onPress?: () => void
  expanded: boolean
  /** settle: the bar stays until the document has drawn it becoming the line, then goes at once. */
  holdFor?: number
  /** Its height as laid out, which follows the text size. */
  onHeight(height: number): void
}

export function ActivityBar({ active, reduce, onPress, expanded, holdFor, onHeight }: ActivityBarProps) {
  const [height, setHeight] = useState(BAR_MIN_HEIGHT)
  const styles = useStyles(makeStyles)
  const [kept, setKept] = useState(active)
  const [handed, setHanded] = useState(holdFor)
  const [progress] = useState(() => new Animated.Value(active ? 1 : 0))
  if (active && (kept?.turn !== active.turn || kept === undefined)) setKept(active)
  const on = active !== undefined
  const settling = !on && kept !== undefined && holdFor !== undefined
  // The signal counts only if it comes after the turn ended.
  if (on && handed !== holdFor) setHanded(holdFor)
  if (settling && handed !== holdFor) {
    setKept(undefined)
    progress.setValue(0)
  }
  useEffect(() => {
    if (!settling) return
    const timer = setTimeout(() => {
      setKept(undefined)
      progress.setValue(0)
    }, 500)
    return () => clearTimeout(timer)
  }, [progress, settling])
  useEffect(() => {
    if (!on && holdFor !== undefined) return
    Animated.timing(progress, {
      toValue: on ? 1 : 0, duration: reduce ? 100 : 150, easing: EASE, useNativeDriver: true
    }).start(({ finished }) => { if (finished && !on) setKept(undefined) })
  }, [holdFor, on, progress, reduce])

  const shown = active ?? kept
  if (shown === undefined) return null
  const label = activityLabel(shown.turn)
  const body = (
    <>
      <Fret still={reduce} />
      <Label text={label} reduce={reduce} />
      <Elapsed since={shown.turn?.startedAt} />
    </>
  )
  return (
    <View style={[styles.anchor, { marginTop: -height }]} pointerEvents="box-none">
        <Animated.View
          role="status"
          onLayout={event => {
            const next = Math.ceil(event.nativeEvent.layout.height)
            setHeight(next)
            onHeight(next)
          }}
          style={[styles.strip, {
            opacity: progress,
            transform: [{
              translateY: reduce ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [height * 0.7, 0] })
            }]
          }]}
        >
          {onPress ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Steps: ${label}`}
              accessibilityState={{ expanded }}
              aria-expanded={expanded}
              onPress={onPress}
              style={({ pressed }) => [styles.card, pressed && styles.pressed]}
            >
              {body}
            </Pressable>
          ) : (
            <View style={styles.card}>{body}</View>
          )}
        </Animated.View>
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  // Takes no room in the layout: it lies over the transcript's end, which the document keeps free.
  // A real box rather than an overflow, so that Android delivers touches to it.
  anchor: { zIndex: 2, overflow: 'hidden' },
  strip: {
    width: '100%', maxWidth: t.layout.readingWidth + 2 * t.space.lg, alignSelf: 'center',
    minHeight: BAR_MIN_HEIGHT, paddingHorizontal: t.space.lg, paddingVertical: t.space.xs,
    backgroundColor: t.colors.canvas
  },
  card: {
    flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: t.space.md,
    paddingHorizontal: t.space.lg, paddingVertical: t.space.sm, borderRadius: t.radius.full, borderWidth: 1,
    borderColor: t.colors.borderSubtle, backgroundColor: t.colors.surfaceRaised
  },
  pressed: { backgroundColor: t.colors.surfacePressed },
  labels: { flex: 1, minWidth: 0, justifyContent: 'center', overflow: 'hidden' },
  label: { ...t.type.small, color: t.colors.textSecondary },
  previous: { position: 'absolute', left: 0, right: 0 },
  elapsed: { ...t.type.caption, color: t.colors.textTertiary, fontVariant: ['tabular-nums'] }
})
