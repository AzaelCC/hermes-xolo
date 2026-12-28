import { useEffect, useState } from 'react'
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native'
import { useReduceMotion } from '../feel/reduce-motion'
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
  /** Prototype (#193): held lit while its page is open; fades when this goes false. */
  lit?: boolean
  onPress(): void
}

export function ListRow({ title, subtitle, meta, state, selected = false, disabled = false, lit = false, onPress }: ListRowProps) {
  const reduce = useReduceMotion()
  const [glow] = useState(() => new Animated.Value(lit ? 1 : 0))
  useEffect(() => {
    if (lit) {
      glow.setValue(1)
      return
    }
    const fade = Animated.timing(glow, { toValue: 0, duration: reduce ? 100 : 300, useNativeDriver: true })
    fade.start()
    return () => fade.stop()
  }, [glow, lit, reduce])
  const { desktop, fontScale } = useTheme()
  const styles = useStyles(makeStyles)
  const [hovered, setHovered] = useState(false)
  const stacked = fontScale >= STACKED_META_AT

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
          <Animated.View pointerEvents="none" style={[styles.glow, { opacity: glow }]} />
          <View style={[styles.line, stacked && styles.stacked]}>
            <Text style={[styles.title, !stacked && styles.inlineTitle]} numberOfLines={1}>{title}</Text>
            {state
              ? <StatePill state={state} stacked={stacked}
                  raised={selected || (!disabled && (pressed || hovered))} />
              : !!meta && <Text style={[styles.meta, !stacked && styles.inlineMeta]}>{meta}</Text>}
          </View>
          {!!subtitle && <Text style={styles.preview} numberOfLines={2}>{subtitle}</Text>}
        </>
      )}
    </Pressable>
  )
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
