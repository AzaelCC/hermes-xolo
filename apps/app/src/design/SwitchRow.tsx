import { Platform, StyleSheet, Switch, Text, View } from 'react-native'
import { useStyles, useTheme, type Theme } from './theme'

interface SwitchRowProps {
  label: string
  value: boolean
  onValueChange(next: boolean): void
  disabled?: boolean
}

export function SwitchRow({ label, value, onValueChange, disabled = false }: SwitchRowProps) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const { accentFill, borderControl, canvas, textOnAccent } = theme.colors
  const webThumb = theme.desktop ? { activeThumbColor: textOnAccent } : {}

  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Switch
        {...webThumb}
        accessibilityLabel={label}
        accessibilityRole={theme.desktop ? undefined : 'switch'}
        accessibilityState={theme.desktop ? undefined : { checked: value, disabled }}
        value={value}
        onValueChange={next => {
          if (!disabled) onValueChange(next)
        }}
        disabled={disabled}
        trackColor={{ true: accentFill, false: borderControl }}
        thumbColor={Platform.OS === 'ios' ? undefined : canvas}
        ios_backgroundColor={borderControl}
        hitSlop={theme.desktop ? undefined : theme.space.sm}
      />
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  row: { minHeight: t.hitTarget, flexDirection: 'row', alignItems: 'center', gap: t.space.md },
  label: { ...t.type.body, color: t.colors.textPrimary, flex: 1 }
})
