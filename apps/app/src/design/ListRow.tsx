import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useStyles, useTheme, type Theme } from './theme'

interface ListRowProps {
  title: string
  subtitle?: string
  meta?: string
  selected?: boolean
  onPress(): void
}

export function ListRow({ title, subtitle, meta, selected = false, onPress }: ListRowProps) {
  const { desktop } = useTheme()
  const styles = useStyles(makeStyles)
  const [hovered, setHovered] = useState(false)

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, meta, subtitle].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      onPress={onPress}
      onHoverIn={desktop ? () => setHovered(true) : undefined}
      onHoverOut={desktop ? () => setHovered(false) : undefined}
      style={({ pressed }) => [
        styles.row, selected && styles.selected, (pressed || hovered) && styles.active
      ]}
    >
      <View style={styles.line}>
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
        {!!meta && <Text style={styles.meta}>{meta}</Text>}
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
  line: { flexDirection: 'row', alignItems: 'baseline', gap: t.space.sm },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary, flex: 1 },
  meta: { ...t.type.caption, color: t.colors.textTertiary, maxWidth: '40%', textAlign: 'right' },
  preview: { ...t.type.small, color: t.colors.textSecondary }
})
