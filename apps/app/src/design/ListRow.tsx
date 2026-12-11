import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useStyles, useTheme, type Theme } from './theme'

interface ListRowProps {
  title: string
  subtitle?: string
  meta?: string
  selected?: boolean
  disabled?: boolean
  onPress(): void
}

// iOS's first accessibility size and Android's 150%: the age keeps the title's line below this,
// and takes its own line from it (design 0003 §7.2).
const STACKED_META_AT = 1.5

export function ListRow({ title, subtitle, meta, selected = false, disabled = false, onPress }: ListRowProps) {
  const { desktop, fontScale } = useTheme()
  const styles = useStyles(makeStyles)
  const [hovered, setHovered] = useState(false)
  const stacked = fontScale >= STACKED_META_AT

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, meta, subtitle].filter(Boolean).join(', ')}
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
      <View style={[styles.line, stacked && styles.stacked]}>
        <Text style={[styles.title, !stacked && styles.inlineTitle]} numberOfLines={1}>{title}</Text>
        {!!meta && <Text style={[styles.meta, !stacked && styles.inlineMeta]}>{meta}</Text>}
      </View>
      {!!subtitle && <Text style={styles.preview} numberOfLines={2}>{subtitle}</Text>}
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
  line: { flexDirection: 'row', alignItems: 'baseline', gap: t.space.sm },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: t.space.xxs },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  inlineTitle: { flex: 1 },
  meta: { ...t.type.caption, color: t.colors.textTertiary },
  inlineMeta: { maxWidth: '40%', textAlign: 'right' },
  preview: { ...t.type.small, color: t.colors.textSecondary }
})
