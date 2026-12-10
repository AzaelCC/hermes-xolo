// Spike #3 prototype: the component set the three restyled screens need. Every value comes from the
// theme; a call site picks a variant or a tone, never a colour or a size.
import { useState, type PropsWithChildren, type ReactNode } from 'react'
import {
  Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View,
  type TextInputProps
} from 'react-native'
import { useStyles, useTheme, type Theme } from './theme'

// ---------------------------------------------------------------------------------------------
// Screen and header

interface ScreenProps {
  title: string
  /** iOS shows a list screen's title large, under the bar; other platforms keep it in the bar. */
  largeTitle?: boolean
  back?: { label: string; onPress(): void }
  actions?: ReactNode
  /** The content column: the reading width, the form width, or the whole window. */
  width?: 'reading' | 'form' | 'full'
  /** False when the screen manages its own scrolling (the session: transcript and composer). */
  scroll?: boolean
  refresh?: { refreshing: boolean; onRefresh(): void }
  /** The sidebar sits on the subtle surface; every other screen on the canvas. */
  surface?: 'canvas' | 'subtle'
}

export function Screen({
  title, largeTitle = false, back, actions, width = 'reading', scroll = true, refresh, surface = 'canvas', children
}: PropsWithChildren<ScreenProps>) {
  const theme = useTheme()
  const styles = useStyles(screenStyles)
  const large = largeTitle && Platform.OS === 'ios'
  const maxWidth = width === 'full' ? undefined : width === 'form' ? theme.layout.formWidth : theme.layout.readingWidth
  const column = [styles.column, maxWidth !== undefined && { maxWidth }]
  return (
    <View style={[styles.screen, surface === 'subtle' && styles.subtle]}>
      <View style={styles.bar}>
        {back && <BackButton {...back} />}
        {!large && <Text accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={BAR_MAX_SCALE} style={styles.barTitle}>{title}</Text>}
        <View style={styles.spacer} />
        {actions && <View style={styles.actions}>{actions}</View>}
      </View>
      {scroll ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={column}
          keyboardShouldPersistTaps="handled"
          refreshControl={refresh && (
            <RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} tintColor={theme.colors.textSecondary} />
          )}
        >
          {large && <Text accessibilityRole="header" maxFontSizeMultiplier={BAR_MAX_SCALE} style={styles.largeTitle}>{title}</Text>}
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.scroll, styles.fixed]}>{children}</View>
      )}
    </View>
  )
}

/** Bar text and titles stop growing at 2x (PRD R4 asks for at least 200%); body text does not stop. */
const BAR_MAX_SCALE = 2

const screenStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.colors.canvas },
  subtle: { backgroundColor: t.colors.surfaceSubtle },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: t.space.xs,
    minHeight: t.desktop ? 48 : 52, paddingHorizontal: t.space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.colors.borderSubtle
  },
  barTitle: { ...t.type.title, color: t.colors.textPrimary, flexShrink: 1, paddingHorizontal: t.space.sm },
  spacer: { flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: t.space.xs },
  scroll: { flex: 1 },
  fixed: { minHeight: 0 },
  column: { width: '100%', alignSelf: 'center', padding: t.space.lg, gap: t.space.lg },
  largeTitle: { ...t.type.largeTitle, color: t.colors.textPrimary, paddingTop: t.space.sm }
})

function BackButton({ label, onPress }: { label: string; onPress(): void }) {
  const theme = useTheme()
  // iOS: a chevron and the label in the accent; elsewhere an arrow, the label for screen readers.
  // At accessibility text sizes iOS drops the label too, leaving room for the title.
  const ios = Platform.OS === 'ios'
  const showLabel = ios && theme.fontScale < 1.5
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', minHeight: theme.hitTarget, minWidth: theme.hitTarget,
        justifyContent: 'center', paddingHorizontal: theme.space.sm, borderRadius: theme.radius.md,
        backgroundColor: pressed ? theme.colors.surfacePressed : 'transparent'
      })}
    >
      <Text maxFontSizeMultiplier={BAR_MAX_SCALE} style={[theme.type.title, { color: ios ? theme.colors.textAccent : theme.colors.textPrimary }]}>
        {ios ? '‹' : '←'}
      </Text>
      {showLabel && <Text maxFontSizeMultiplier={BAR_MAX_SCALE} style={[theme.type.label, { color: theme.colors.textAccent, marginLeft: theme.space.xs }]}>{label}</Text>}
    </Pressable>
  )
}

// ---------------------------------------------------------------------------------------------
// Button

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'

interface ButtonProps {
  title: string
  onPress(): void
  variant?: ButtonVariant
  disabled?: boolean
  accessibilityLabel?: string
}

export function Button({ title, onPress, variant = 'secondary', disabled = false, accessibilityLabel }: ButtonProps) {
  const theme = useTheme()
  const [hovered, setHovered] = useState(false)
  const { colors } = theme
  const fill = (pressed: boolean): string => {
    const active = pressed || hovered
    switch (variant) {
      case 'primary': return active ? colors.accentFillPressed : colors.accentFill
      case 'secondary': return active ? colors.borderSubtle : colors.surfacePressed
      case 'quiet': return active ? colors.surfacePressed : 'transparent'
      case 'danger': return active ? colors.surfacePressed : colors.dangerSurface
    }
  }
  const ink = variant === 'primary' ? colors.textOnAccent : variant === 'danger' ? colors.dangerText : variant === 'quiet' ? colors.textAccent : colors.textPrimary
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        minHeight: theme.hitTarget,
        paddingHorizontal: theme.space.lg,
        paddingVertical: theme.space.sm,
        borderRadius: theme.radius.md,
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: 'flex-start',
        backgroundColor: fill(pressed),
        // Disabled controls are exempt from WCAG contrast; they fade as a whole.
        opacity: disabled ? 0.45 : 1
      })}
    >
      <Text style={[theme.type.label, { color: ink, textAlign: 'center' }]}>{title}</Text>
    </Pressable>
  )
}

// ---------------------------------------------------------------------------------------------
// List row

interface ListRowProps {
  title: string
  subtitle?: string
  meta?: string
  selected?: boolean
  onPress(): void
}

export function ListRow({ title, subtitle, meta, selected = false, onPress }: ListRowProps) {
  const theme = useTheme()
  const styles = useStyles(rowStyles)
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      accessibilityState={{ selected }}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.row,
        { minHeight: theme.hitTarget + theme.space.lg },
        (pressed || hovered) && styles.pressed,
        selected && styles.selected
      ]}
    >
      <View style={styles.line}>
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
        {meta && <Text style={styles.meta}>{meta}</Text>}
      </View>
      {subtitle && <Text style={styles.subtitle} numberOfLines={2}>{subtitle}</Text>}
    </Pressable>
  )
}

const rowStyles = (t: Theme) => StyleSheet.create({
  row: { paddingVertical: t.space.md, paddingHorizontal: t.space.md, borderRadius: t.radius.md, gap: t.space.xxs, justifyContent: 'center' },
  pressed: { backgroundColor: t.colors.surfacePressed },
  selected: { backgroundColor: t.colors.surfaceSelected },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: t.space.sm },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary, flex: 1 },
  meta: { ...t.type.caption, color: t.colors.textTertiary },
  subtitle: { ...t.type.small, color: t.colors.textSecondary }
})

// ---------------------------------------------------------------------------------------------
// Text field

export function TextField({ label, error, hint, ...input }: TextInputProps & { label: string; error?: string; hint?: string }) {
  const theme = useTheme()
  const styles = useStyles(fieldStyles)
  const [focused, setFocused] = useState(false)
  const disabled = input.editable === false
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={theme.colors.textTertiary}
        selectionColor={theme.colors.accentFill}
        {...input}
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        onFocus={event => { setFocused(true); input.onFocus?.(event) }}
        onBlur={event => { setFocused(false); input.onBlur?.(event) }}
        style={[
          styles.input,
          // iOS draws a single-line input's text low when lineHeight is set.
          !input.multiline && styles.singleLine,
          { minHeight: theme.hitTarget },
          focused && styles.focused,
          error !== undefined && styles.invalid,
          disabled && styles.disabled
        ]}
      />
      {error !== undefined
        ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
        : hint !== undefined && <Text style={styles.hint}>{hint}</Text>}
    </View>
  )
}

const fieldStyles = (t: Theme) => StyleSheet.create({
  field: { gap: t.space.xs },
  label: { ...t.type.label, color: t.colors.textPrimary },
  input: {
    ...t.type.body, color: t.colors.textPrimary, backgroundColor: t.colors.canvas,
    borderWidth: 1, borderColor: t.colors.borderControl, borderRadius: t.radius.md,
    paddingHorizontal: t.space.md, paddingVertical: t.space.sm
  },
  singleLine: { lineHeight: undefined },
  // A second pixel drawn as a shadow, so focusing does not shift the text.
  focused: { borderColor: t.colors.focusRing, boxShadow: `0 0 0 1px ${t.colors.focusRing}` },
  invalid: { borderColor: t.colors.dangerText },
  disabled: { backgroundColor: t.colors.surfaceSubtle, color: t.colors.textSecondary },
  error: { ...t.type.small, color: t.colors.dangerText },
  hint: { ...t.type.small, color: t.colors.textSecondary }
})

// ---------------------------------------------------------------------------------------------
// Switch row

export function SwitchRow({ label, value, onValueChange, disabled }: { label: string; value: boolean; onValueChange(next: boolean): void; disabled?: boolean }) {
  const theme = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.md, minHeight: theme.hitTarget }}>
      <Text style={[theme.type.body, { color: theme.colors.textPrimary, flex: 1 }]}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ true: theme.colors.accentFill, false: theme.colors.borderControl }}
        thumbColor={Platform.OS === 'android' ? theme.colors.canvas : undefined}
        ios_backgroundColor={theme.colors.borderControl}
      />
    </View>
  )
}

// ---------------------------------------------------------------------------------------------
// Banner

type Tone = 'info' | 'warning' | 'danger'

export function Banner({ tone = 'info', message, children }: PropsWithChildren<{ tone?: Tone; message: string }>) {
  const theme = useTheme()
  const { colors } = theme
  const surface = tone === 'danger' ? colors.dangerSurface : tone === 'warning' ? colors.warningSurface : colors.surfaceSubtle
  const ink = tone === 'danger' ? colors.dangerText : tone === 'warning' ? colors.warningText : colors.textPrimary
  return (
    <View
      accessibilityRole={tone === 'danger' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.space.sm,
        backgroundColor: surface, borderRadius: theme.radius.lg,
        paddingHorizontal: theme.space.lg, paddingVertical: theme.space.md
      }}
    >
      <Text style={[theme.type.small, { color: ink, flexGrow: 1, flexShrink: 1, flexBasis: 200 }]}>{message}</Text>
      {children}
    </View>
  )
}

/** An inline message with no actions: a banner in the danger tone. */
export function Notice({ children }: { children: string }) {
  return <Banner tone="danger" message={children} />
}

// ---------------------------------------------------------------------------------------------
// Composer

interface ComposerProps {
  value: string
  onChangeText(text: string): void
  onSend(): void
  canSend: boolean
  editable: boolean
}

const COMPOSER_MAX_LINES = 8

export function Composer({ value, onChangeText, onSend, canSend, editable }: ComposerProps) {
  const theme = useTheme()
  const styles = useStyles(composerStyles)
  const [focused, setFocused] = useState(false)
  // maxHeight is layout, which does not scale with the text: scale it to the text's real line height.
  const lineHeight = (theme.type.body.lineHeight ?? 24) * theme.fontScale
  return (
    <View style={styles.dock}>
      <View style={[styles.card, focused && styles.focused]}>
        <TextInput
          accessibilityLabel="Message"
          placeholder="Message"
          placeholderTextColor={theme.colors.textTertiary}
          selectionColor={theme.colors.accentFill}
          multiline
          value={value}
          onChangeText={onChangeText}
          editable={editable}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, { maxHeight: lineHeight * COMPOSER_MAX_LINES + theme.space.lg }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          disabled={!canSend}
          onPress={onSend}
          // 36 dp drawn, the platform's hit target felt.
          hitSlop={Math.max(0, (theme.hitTarget - 36) / 2)}
          style={({ pressed }) => [
            styles.send,
            { backgroundColor: canSend ? (pressed ? theme.colors.accentFillPressed : theme.colors.accentFill) : theme.colors.surfacePressed }
          ]}
        >
          {/* An icon, not text: it keeps its size inside the fixed circle. */}
          <Text allowFontScaling={false} importantForAccessibility="no" style={[theme.type.bodyStrong, { color: canSend ? theme.colors.textOnAccent : theme.colors.textTertiary }]}>↑</Text>
        </Pressable>
      </View>
    </View>
  )
}

const composerStyles = (t: Theme) => StyleSheet.create({
  dock: { width: '100%', maxWidth: t.layout.readingWidth, alignSelf: 'center', paddingHorizontal: t.space.md, paddingBottom: t.space.md, paddingTop: t.space.xs },
  card: {
    flexDirection: 'row', alignItems: 'flex-end', gap: t.space.sm,
    backgroundColor: t.colors.surfaceRaised, borderRadius: t.radius.xl,
    borderWidth: 1, borderColor: t.colors.borderSubtle, boxShadow: t.elevation.raised,
    paddingLeft: t.space.lg, paddingRight: t.space.sm, paddingVertical: t.space.sm
  },
  focused: { borderColor: t.colors.focusRing, boxShadow: `${t.elevation.raised}, 0 0 0 1px ${t.colors.focusRing}` },
  input: { ...t.type.body, color: t.colors.textPrimary, flex: 1, paddingVertical: t.space.xs, minHeight: t.hitTarget - t.space.sm },
  send: { width: 36, height: 36, borderRadius: t.radius.full, alignItems: 'center', justifyContent: 'center' }
})
