import { useState } from 'react'
import { Pressable, StyleSheet } from 'react-native'
import { Icon, type IconName } from './icons'
import { useStyles, useTheme, type Theme } from './theme'

interface IconButtonProps {
  icon: IconName
  label: string
  onPress(): void
  disabled?: boolean
}

export function IconButton({ icon, label, onPress, disabled = false }: IconButtonProps) {
  const { desktop } = useTheme()
  const styles = useStyles(makeStyles)
  const [hovered, setHovered] = useState(false)

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={desktop ? () => setHovered(true) : undefined}
      onHoverOut={desktop ? () => setHovered(false) : undefined}
      style={({ pressed }) => [
        styles.button,
        !disabled && (pressed || hovered) && styles.active,
        disabled && styles.disabled
      ]}
    >
      <Icon name={icon} size={desktop ? 18 : 22} />
    </Pressable>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  button: {
    width: t.hitTarget, height: t.hitTarget, flexShrink: 0,
    alignItems: 'center', justifyContent: 'center',
    borderRadius: t.desktop ? t.radius.md : t.radius.full
  },
  active: { backgroundColor: t.colors.surfacePressed },
  disabled: { opacity: 0.45 }
})
