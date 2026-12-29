// The activity bar (design 0003 §6.9, design 0005 §6.11): the only sign that a turn is running. It
// lies over the end of what is above it, which keeps `onRoom` px free, so its coming and going
// resizes nothing. It grows out of the composer's edge below it and sinks back into it.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native'
import Animated, {
  Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming
} from 'react-native-reanimated'
import { bezierPoints } from './easing'
import { decorative, Fret } from './icons'
import { KeyboardLifted } from './keyboard'
import { useStyles, useTheme, type Theme } from './theme'
import { usePoliteAnnouncement } from './usePoliteAnnouncement'

/** The shortest time a label stays, so that quick steps do not flicker (design 0003 §4.8). */
export const LABEL_MIN_MS = 450
/** The share of a label change the old label takes to leave, before the new one arrives. */
const LEAVING = 0.4

export interface Activity {
  /** What the agent is doing now. */
  label: string
  /** How long the turn has run, when its start is known. */
  time?: string
}

interface ActivityBarProps {
  /** Absent once the turn has ended: the bar leaves. */
  activity?: Activity
  /** How many px the bar covers, to be kept free; 0 as soon as it starts to leave. */
  onRoom(height: number): void
}

export function ActivityBar({ activity, onRoom }: ActivityBarProps) {
  const { duration: leaveMs } = useTiming()
  const [last, setLast] = useState(activity)
  if (activity !== undefined && (activity.label !== last?.label || activity.time !== last.time)) {
    setLast(activity)
  }
  const on = activity !== undefined
  // What it said stays while it sinks, and then it is gone.
  useEffect(() => {
    if (on) return
    const timer = setTimeout(() => setLast(undefined), leaveMs)
    return () => clearTimeout(timer)
  }, [on, leaveMs])
  const shown = activity ?? last
  if (shown === undefined) return null
  return <Bar activity={shown} on={on} onRoom={onRoom} />
}

/** The label of now, held for at least `LABEL_MIN_MS`, and the one it replaced. */
function useHeldLabel(label: string) {
  const [held, setHeld] = useState(() => ({ text: label, previous: '', change: 0, at: Date.now() }))
  useEffect(() => {
    if (label === held.text) return
    const timer = setTimeout(
      () => setHeld({ text: label, previous: held.text, change: held.change + 1, at: Date.now() }),
      Math.max(0, held.at + LABEL_MIN_MS - Date.now())
    )
    return () => clearTimeout(timer)
  }, [held, label])
  return held
}

function useTiming() {
  const { motion } = useTheme()
  // One function for one curve, so an effect that names it does not restart on every render.
  const easing = useMemo(() => Easing.bezier(...bezierPoints(motion.easing)), [motion.easing])
  return {
    duration: motion.duration('quick', 'fade'),
    /** 0 under reduce motion: nothing slides then, it only fades. */
    moves: motion.duration('quick', 'move') > 0 ? 1 : 0,
    easing
  }
}

function Bar({ activity, on, onRoom }: { activity: Activity; on: boolean; onRoom(height: number): void }) {
  const styles = useStyles(makeStyles)
  const { duration, moves, easing } = useTiming()
  const [height, setHeight] = useState(0)
  const progress = useSharedValue(0)
  const label = useHeldLabel(activity.label)
  const measured = height > 0
  // VoiceOver ignores live regions; Android and the web use the one below.
  usePoliteAnnouncement(label.text)

  useEffect(() => {
    // Its height is how far it has to rise, so it waits to be measured.
    if (on && !measured) return
    // Our theme decides about reduce motion, under which this still fades.
    progress.value = withTiming(on ? 1 : 0, { duration, easing, reduceMotion: ReduceMotion.Never })
  }, [on, measured, duration, easing, progress])
  useEffect(() => { onRoom(on ? height : 0) }, [on, height, onRoom])
  useEffect(() => () => onRoom(0), [onRoom])

  const style = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * height * moves }]
  }), [height, moves])
  const measure = useCallback((event: LayoutChangeEvent) => {
    setHeight(Math.ceil(event.nativeEvent.layout.height))
  }, [])

  return (
    // It stands on the composer, and rides the keyboard with it (ADR 0016).
    <KeyboardLifted style={styles.anchor}>
      <Animated.View testID="activity-bar" onLayout={measure} style={[styles.strip, style]}>
        <View
          accessible
          role="status"
          accessibilityLabel={label.text}
          accessibilityLiveRegion="polite"
          style={styles.pill}
        >
          <Fret />
          <View style={styles.labels}>
            {label.previous !== '' && (
              <Label key={label.change - 1} text={label.previous} leaving />
            )}
            <Label key={label.change} text={label.text} arriving={label.change > 0} />
          </View>
          {activity.time !== undefined && (
            // A tick is not a change to announce.
            <Text {...decorative} style={styles.time}>{activity.time}</Text>
          )}
        </View>
      </Animated.View>
    </KeyboardLifted>
  )
}

/**
 * One label. It rises in once the one before it has left, so that two are never legible on top of
 * each other. Keyed by its change, so the one leaving is the view that was showing it.
 */
function Label({ text, arriving = false, leaving = false }: {
  text: string
  arriving?: boolean
  leaving?: boolean
}) {
  const styles = useStyles(makeStyles)
  const { space } = useTheme()
  const { duration, moves, easing } = useTiming()
  const shown = useSharedValue(arriving ? 0 : 1)
  useEffect(() => {
    const timing = (part: number) => ({ duration: duration * part, easing, reduceMotion: ReduceMotion.Never })
    if (leaving) shown.value = withTiming(0, timing(LEAVING))
    else {
      shown.value = withDelay(duration * LEAVING, withTiming(1, timing(1 - LEAVING)), ReduceMotion.Never)
    }
  }, [leaving, duration, easing, shown])
  const rise = space.sm * moves * (leaving ? -1 : 1)
  const style = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * rise }]
  }), [rise])
  return (
    <Animated.Text
      {...(leaving ? decorative : undefined)}
      style={[styles.label, leaving && styles.leaving, style]}
    >
      {text}
    </Animated.Text>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  // Takes no room in the layout, and cuts off the bar where the composer's edge is.
  anchor: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', overflow: 'hidden' },
  // The canvas behind the pill, so the transcript seems to end above the bar.
  strip: {
    width: '100%', maxWidth: t.layout.readingWidth + 2 * t.space.lg,
    paddingHorizontal: t.space.lg, paddingVertical: t.space.xxs, backgroundColor: t.colors.canvas
  },
  // What is drawn, not what is touched: once the bar is a button (#206), its press area is a taller,
  // unpainted view around it, at least the hit target.
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: t.space.sm, minHeight: t.layout.activityPillHeight,
    paddingHorizontal: t.space.md, paddingVertical: t.space.xs, borderRadius: t.radius.full,
    borderWidth: 1, borderColor: t.colors.borderSubtle, backgroundColor: t.colors.surfaceRaised
  },
  labels: { flex: 1, minWidth: 0 },
  label: { ...t.type.small, color: t.colors.textSecondary },
  leaving: { position: 'absolute', left: 0, right: 0 },
  time: { ...t.type.caption, flexShrink: 0, color: t.colors.textTertiary, fontVariant: ['tabular-nums'] }
})
