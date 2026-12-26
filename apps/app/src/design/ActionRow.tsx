import { useState, type Ref } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { ViewRef } from './focus'
import { Icon, type IconName } from './icons'
import { useStyles, useTheme, type Theme } from './theme'

/** One thing an action sheet or a menu offers. */
export interface ActionItem {
  key: string
  label: string
  /** A 20 dp glyph before the label in a sheet, 16 in a menu. */
  icon?: IconName
  /** Rendered in `dangerText`; it fills `dangerSurface` when pressed, hovered or focused. */
  destructive?: boolean
  disabled?: boolean
  onSelect(): void
}

interface ActionRowProps {
  item: ActionItem
  /** A sheet's rows are as tall as the hit target; a menu's are compact. */
  size: 'sheet' | 'menu'
  /** Why the disabled rows are: read out as their hint. */
  reason?: string
  /** A menu's roving tab stop: only the row that has the keyboard is reachable with Tab. */
  tabIndex?: 0 | -1
  ref?: Ref<ViewRef>
  onPress(): void
  /** The pointer has come to rest on the row, or the keyboard has. */
  onActive?(): void
}

/** The row of design 0004 §12.2's `ActionSheet` and `Menu`: a glyph, a label and four fills. */
export function ActionRow({ item, size, reason, tabIndex, ref, onPress, onActive }: ActionRowProps) {
  const { desktop } = useTheme()
  const styles = useStyles(makeStyles)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const { label, icon, destructive = false, disabled = false } = item
  const compact = size === 'menu'
  // A desktop menu's rows are `menuitem`s, as the web's menu pattern has it; a phone's are buttons.
  const role = compact && desktop ? 'menuitem' : 'button'

  return (
    <Pressable
      ref={ref}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={disabled ? reason : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled}
      tabIndex={tabIndex}
      onPress={onPress}
      onHoverIn={desktop ? () => {
        setHovered(true)
        if (!disabled) onActive?.()
      } : undefined}
      onHoverOut={desktop ? () => setHovered(false) : undefined}
      onFocus={() => {
        setFocused(true)
        onActive?.()
      }}
      onBlur={() => {
        setFocused(false)
        // A menu's pointer rest moves focus to the row, so focus leaving ends its hover too: the
        // keyboard moving on to another row must not leave two rows filled.
        if (compact) setHovered(false)
      }}
      style={({ pressed }) => [
        styles.row, compact && styles.menuRow,
        !disabled && (pressed || hovered || focused) && (destructive ? styles.dangerActive : styles.active),
        disabled && styles.disabled
      ]}
    >
      {icon && <View style={styles.glyph}><Icon name={icon} color={destructive ? 'dangerText' : 'textPrimary'} size={compact ? 16 : 20} /></View>}
      <Text style={[compact ? styles.menuLabel : styles.label, destructive && styles.danger]}>{label}</Text>
    </Pressable>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: t.space.md + t.space.xxs, minHeight: t.hitTarget,
    paddingVertical: t.space.xs, paddingHorizontal: t.space.sm, borderRadius: t.radius.md
  },
  menuRow: { gap: t.space.sm + t.space.xxs, paddingHorizontal: t.space.sm + t.space.xxs, borderRadius: t.radius.sm },
  glyph: { flexShrink: 0 },
  label: { ...t.type.body, color: t.colors.textPrimary, flex: 1, flexShrink: 1 },
  menuLabel: { ...t.type.small, color: t.colors.textPrimary, flex: 1, flexShrink: 1 },
  danger: { color: t.colors.dangerText },
  active: { backgroundColor: t.colors.surfacePressed },
  dangerActive: { backgroundColor: t.colors.dangerSurface },
  disabled: { opacity: 0.45 }
})
