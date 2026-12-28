import { useEffect, useState, type ComponentRef, type Ref } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { getScaledLineHeight } from './font-scale'
import { Icon } from './icons'
import { Notice } from './Notice'
import { useStyles, useTheme, type Theme } from './theme'
import { typeScale } from './tokens'

interface ComposerProps {
  /** THROWAWAY (#193): the send flight starts here. */
  inputRef?: Ref<ComponentRef<typeof TextInput>>
  value: string
  onChangeText(text: string): void
  onSend(): void
  /** When the text input loses focus, or on desktop when the window does. */
  onBlur?(): void
  canSend: boolean
  hostName: string
  /** False while there is no session to write to. */
  editable?: boolean
  /** Why sending is disabled, when the connection bar gives one (R19). */
  reason?: string
  /** A draft that could not be kept on the device (design 0004 §10). */
  notice?: string
}

const MAX_LINES = 8
const SEND_SIZE = 36

export function Composer({
  value, onChangeText, onSend, onBlur, canSend, hostName, editable = true, reason, notice, inputRef
}: ComposerProps) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const [focused, setFocused] = useState(false)
  const desktopInput = theme.desktop ? { rows: 1, dataSet: { xoloComposer: 'input' } } : {}
  const desktopEdge = theme.desktop ? { dataSet: { xoloFocusEdge: true } } : {}

  // Switching to another app leaves the input focused in Electron's renderer: flush on window blur.
  useEffect(() => {
    if (!theme.desktop || !onBlur || typeof window === 'undefined') return
    const hostWindow = window
    hostWindow.addEventListener('blur', onBlur)
    return () => hostWindow.removeEventListener('blur', onBlur)
  }, [theme.desktop, onBlur])

  return (
    <View style={styles.dock}>
      {notice !== undefined && <Notice>{notice}</Notice>}
      <View {...desktopEdge} style={[styles.card, focused && styles.focused]}>
        <TextInput
          ref={inputRef}
          {...desktopInput}
          accessibilityLabel="Message"
          accessibilityState={{ disabled: !editable }}
          editable={editable}
          placeholder={theme.desktop && hostName ? `Message ${hostName}` : 'Message'}
          placeholderTextColor={theme.colors.textTertiary}
          selectionColor={theme.colors.accentFill}
          multiline
          scrollEnabled
          value={value}
          onChangeText={onChangeText}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            onBlur?.()
          }}
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityHint={!canSend ? reason : undefined}
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          hitSlop={Math.max(0, (theme.hitTarget - SEND_SIZE) / 2)}
          onPress={onSend}
          style={({ pressed }) => [
            styles.send, pressed && styles.sendPressed, !canSend && styles.sendDisabled
          ]}
        >
          <Icon name="send" color={canSend ? 'textOnAccent' : 'textTertiary'} size={18} />
        </Pressable>
      </View>
      {theme.desktop && <Text style={styles.hint}>Enter to send · Shift+Enter for a new line</Text>}
    </View>
  )
}

const makeStyles = (t: Theme) => {
  const pad = t.space.xs + t.space.xxs
  // React Native scales text styles. Only the layout bounds need the scale here.
  const lineHeight = t.type.body.lineHeight ?? typeScale.body.lineHeight
  const scaledLineHeight = getScaledLineHeight(lineHeight, t.fontScale)
  return StyleSheet.create({
    dock: {
      width: '100%', maxWidth: t.layout.readingWidth + 2 * t.space.lg, alignSelf: 'center',
      paddingHorizontal: t.space.lg, paddingTop: t.space.sm,
      paddingBottom: t.desktop ? t.space.lg : t.space.md, gap: t.space.xs
    },
    card: {
      flexDirection: 'row', alignItems: 'flex-end', gap: t.space.sm,
      backgroundColor: t.colors.surfaceRaised, borderRadius: t.radius.composer,
      borderWidth: 1, borderColor: t.colors.borderSubtle,
      paddingLeft: t.space.lg, paddingRight: pad, paddingVertical: pad
    },
    focused: { borderColor: t.colors.focusRing, boxShadow: `0 0 0 1px ${t.colors.focusRing}` },
    input: {
      ...t.type.body, color: t.colors.textPrimary, flex: 1, minWidth: 0,
      paddingVertical: pad, paddingHorizontal: 0, textAlignVertical: 'top', includeFontPadding: false,
      minHeight: scaledLineHeight + 2 * pad,
      maxHeight: MAX_LINES * scaledLineHeight + 2 * pad
    },
    send: {
      width: SEND_SIZE, height: SEND_SIZE, flexShrink: 0, borderRadius: t.radius.full,
      alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.accentFill
    },
    sendPressed: { backgroundColor: t.colors.accentFillPressed },
    sendDisabled: { backgroundColor: t.colors.surfacePressed },
    hint: { ...t.type.caption, color: t.colors.textTertiary, textAlign: 'center' }
  })
}
