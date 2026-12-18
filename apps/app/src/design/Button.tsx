import { useState } from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { Icon, type IconName } from './icons'
import { useStyles, useTheme, type Theme } from './theme'
import type { ColorRoles } from './tokens'

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'

interface ButtonProps {
  title: string
  onPress(): void
  variant?: ButtonVariant
  icon?: IconName
  disabled?: boolean
  block?: boolean
  accessibilityLabel?: string
  /** Why it is disabled: read out as the hint, so R19's reason is not only on screen. */
  reason?: string
}

const ink = {
  primary: 'textOnAccent', secondary: 'textPrimary', quiet: 'textAccent', danger: 'dangerText'
} satisfies Record<ButtonVariant, keyof ColorRoles>

export function Button({
  title, onPress, variant = 'secondary', icon, disabled = false, block = false, accessibilityLabel, reason
}: ButtonProps) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const [hovered, setHovered] = useState(false)
  const canHover = theme.desktop && variant === 'quiet'
  const minHeight = theme.desktop ? 36 : 40
  const extraTarget = Math.max(0, (theme.hitTarget - minHeight) / 2)

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityHint={disabled ? reason : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={canHover ? () => setHovered(true) : undefined}
      onHoverOut={canHover ? () => setHovered(false) : undefined}
      hitSlop={extraTarget}
      style={({ pressed }) => [
        styles.button, { minHeight }, styles[variant], block && styles.block,
        !disabled && variant !== 'danger' && (pressed || (canHover && hovered)) && (variant === 'primary' ? styles.primaryActive : styles.active),
        disabled && styles.disabled
      ]}
    >
      {icon && <Icon name={icon} color={ink[variant]} size={16} />}
      <Text style={[
        styles.label, { color: theme.colors[ink[variant]] }, variant === 'primary' && styles.primaryLabel
      ]}>{title}</Text>
    </Pressable>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start',
    maxWidth: '100%', gap: t.space.sm, paddingHorizontal: t.space.lg, paddingVertical: t.space.xs,
    borderRadius: t.radius.full
  },
  block: { alignSelf: 'stretch' },
  primary: { backgroundColor: t.colors.accentFill },
  secondary: { borderWidth: 1, borderColor: t.colors.borderQuiet },
  quiet: { paddingHorizontal: t.space.md },
  danger: { backgroundColor: t.colors.dangerSurface },
  primaryActive: { backgroundColor: t.colors.accentFillPressed },
  active: { backgroundColor: t.colors.surfacePressed },
  disabled: { opacity: 0.45 },
  label: { ...t.type.label, textAlign: 'center', flexShrink: 1 },
  primaryLabel: { fontWeight: '600' }
})
