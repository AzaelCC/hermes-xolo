import { useState, type Ref } from 'react'
import { Pressable, StyleSheet } from 'react-native'
import type { ViewRef } from './focus'
import { Icon, type IconName } from './icons'
import { useStyles, useTheme, type Theme } from './theme'

interface IconButtonProps {
  icon: IconName
  label: string
  onPress(): void
  disabled?: boolean
  /** Set when the button opens a menu: whether it is open. */
  expanded?: boolean
  /** Lets a menu anchor to the button, and give it focus back. */
  ref?: Ref<ViewRef>
}

export function IconButton({ icon, label, onPress, disabled = false, expanded, ref }: IconButtonProps) {
  const { desktop } = useTheme()
  const styles = useStyles(makeStyles)
  const [hovered, setHovered] = useState(false)

  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, expanded }}
      aria-haspopup={desktop && expanded !== undefined ? 'menu' : undefined}
      aria-expanded={expanded}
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
