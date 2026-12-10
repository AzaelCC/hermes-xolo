import { useId, useState } from 'react'
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { useStyles, useTheme, type Theme } from './theme'
import { usePoliteAnnouncement } from './usePoliteAnnouncement'

interface TextFieldProps extends Omit<TextInputProps, 'style' | 'placeholderTextColor' | 'selectionColor'> {
  label: string
  error?: string
  hint?: string
}

export function TextField({
  label, error, hint, multiline, editable, readOnly, onFocus, onBlur, accessibilityState, ...input
}: TextFieldProps) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const [focused, setFocused] = useState(false)
  const descriptionId = useId()
  const disabled = readOnly === true || editable === false
  const description = error ?? hint
  usePoliteAnnouncement(error)

  const webAccessibility = theme.desktop ? {
    disabled,
    'aria-invalid': error !== undefined,
    'aria-describedby': description !== undefined ? descriptionId : undefined
  } : {}

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {/* Native text inputs supply their own editing role; Android rejects an explicit "textbox". */}
      <TextInput
        {...input}
        {...webAccessibility}
        accessibilityLabel={label}
        accessibilityHint={theme.desktop ? undefined : description}
        accessibilityState={{ ...accessibilityState, disabled }}
        editable={!disabled}
        multiline={multiline}
        placeholderTextColor={theme.colors.textTertiary}
        selectionColor={theme.colors.accentFill}
        onFocus={event => {
          setFocused(true)
          onFocus?.(event)
        }}
        onBlur={event => {
          setFocused(false)
          onBlur?.(event)
        }}
        style={[styles.input, multiline && styles.multiline, disabled && styles.disabled, focused && styles.focused]}
      />
      <View accessibilityLiveRegion="polite">
        {description !== undefined && (
          <Text nativeID={descriptionId} style={error !== undefined ? styles.error : styles.hint}>
            {description}
          </Text>
        )}
      </View>
    </View>
  )
}

const makeStyles = (t: Theme) => {
  const { lineHeight, ...singleLine } = t.type.body
  return StyleSheet.create({
    field: { gap: t.space.xs },
    label: { ...t.type.label, color: t.colors.textPrimary },
    input: {
      ...singleLine, color: t.colors.textPrimary, backgroundColor: t.colors.canvas,
      minHeight: t.hitTarget, borderWidth: 1, borderColor: t.colors.borderControl, borderRadius: t.radius.md,
      paddingHorizontal: t.space.md, paddingVertical: t.space.sm
    },
    multiline: { lineHeight, textAlignVertical: 'top' },
    focused: { borderColor: t.colors.focusRing, boxShadow: `0 0 0 1px ${t.colors.focusRing}` },
    disabled: { backgroundColor: t.colors.surfaceSubtle, color: t.colors.textSecondary },
    error: { ...t.type.small, color: t.colors.dangerText },
    hint: { ...t.type.small, color: t.colors.textSecondary }
  })
}
