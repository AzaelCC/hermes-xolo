import { useEffect, useState } from 'react'
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { bezierPoints } from './bezier-points'
import { STACKED_META_AT, StatePill, type RowState } from './StatePill'
import { useStyles, useTheme, type Theme } from './theme'

interface ListRowProps {
  title: string
  subtitle?: string
  meta?: string
  /** The session's live state, which takes the meta's place. */
  state?: RowState
  selected?: boolean
  disabled?: boolean
  /** Its page is open: it stays lit, and fades once this turns false (design 0003 §4.8). */
  lit?: boolean
  onPress(): void
}

export function ListRow({ title, subtitle, meta, state, selected = false, disabled = false, lit = false, onPress }: ListRowProps) {
  const { desktop, fontScale, motion } = useTheme()
  const styles = useStyles(makeStyles)
  const [hovered, setHovered] = useState(false)
  const stacked = fontScale >= STACKED_META_AT
  const glow = useGlow(lit, motion)

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, state ? state.name : meta, subtitle].filter(Boolean).join(', ')}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={desktop ? () => setHovered(true) : undefined}
      onHoverOut={desktop ? () => setHovered(false) : undefined}
      style={({ pressed }) => [
        styles.row, selected && styles.selected, !disabled && (pressed || hovered) && styles.active,
        disabled && styles.disabled
      ]}
    >
      {({ pressed }) => (
        <>
          <Animated.View testID="lit" pointerEvents="none" style={[styles.glow, { opacity: glow }]} />
          <View style={[styles.line, stacked && styles.stacked]}>
            <Text style={[styles.title, !stacked && styles.inlineTitle]} numberOfLines={1}>{title}</Text>
            {state
              ? <StatePill state={state} stacked={stacked}
                  raised={selected || lit || (!disabled && (pressed || hovered))} />
              : !!meta && <Text style={[styles.meta, !stacked && styles.inlineMeta]}>{meta}</Text>}
          </View>
          {!!subtitle && <Text style={styles.preview} numberOfLines={2}>{subtitle}</Text>}
        </>
      )}
    </Pressable>
  )
}

/** 1 while lit. After, it holds while the page over it leaves, then fades. */
function useGlow(lit: boolean, motion: Theme['motion']): Animated.Value {
  const [glow] = useState(() => new Animated.Value(lit ? 1 : 0))
  const [was, setWas] = useState(lit)
  const delay = motion.duration('travel', 'move')
  const duration = motion.duration('fast', 'fade')
  useEffect(() => {
    if (lit) {
      glow.setValue(1)
      setWas(true)
      return
    }
    if (!was) return
    const fade = Animated.timing(glow, {
      toValue: 0, delay, duration, easing: Easing.bezier(...bezierPoints(motion.easing)),
      useNativeDriver: Platform.OS !== 'web'
    })
    fade.start(({ finished }) => { if (finished) setWas(false) })
    return () => fade.stop()
  }, [glow, lit, was, delay, duration, motion.easing])
  return glow
}

const makeStyles = (t: Theme) => StyleSheet.create({
  row: {
    minHeight: t.hitTarget, padding: t.space.md, borderRadius: t.radius.md,
    gap: t.space.xxs, justifyContent: 'center'
  },
  active: { backgroundColor: t.colors.surfacePressed },
  selected: { backgroundColor: t.colors.surfaceSelected },
  disabled: { opacity: 0.45 },
  glow: { ...StyleSheet.absoluteFill, borderRadius: t.radius.md, backgroundColor: t.colors.surfacePressed },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: t.space.sm },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: t.space.xxs },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  inlineTitle: { flex: 1 },
  meta: { ...t.type.caption, color: t.colors.textTertiary },
  inlineMeta: { maxWidth: '40%', textAlign: 'right' },
  preview: { ...t.type.small, color: t.colors.textSecondary }
})
