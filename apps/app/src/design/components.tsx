// Spike #3 prototype (second run): the component set, matched to the approved mockups in
// docs/design/0003-design-language/. Every value comes from the
// theme; a call site picks a variant or a tone, never a colour or a size.
import { useState, type PropsWithChildren, type ReactNode } from 'react'
import {
  Image, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View,
  type TextInputProps
} from 'react-native'
import { Icon, type IconName } from './icons'
import { useStyles, useTheme, type Theme } from './theme'

// ---------------------------------------------------------------------------------------------
// Screen and header

interface ScreenProps {
  title: string
  /** A quiet second line: the host under a session's title. */
  subtitle?: string
  /** iOS shows a list screen's title large, under the bar; other platforms keep it in the bar. */
  largeTitle?: boolean
  back?: { label: string; onPress(): void }
  actions?: ReactNode
  /** The content column: the reading width, the form width, or the whole window. */
  width?: 'reading' | 'form' | 'full'
  /** False when the screen manages its own scrolling (the session: transcript and composer). */
  scroll?: boolean
  refresh?: { refreshing: boolean; onRefresh(): void }
  /** The desktop sidebar sits on the subtle surface; every other screen on the canvas. */
  surface?: 'canvas' | 'subtle'
  /** False for the desktop sidebar, which draws its own header (SidebarHeader). */
  bar?: boolean
}

export function Screen({
  title, subtitle, largeTitle = false, back, actions, width = 'reading', scroll = true, refresh, surface = 'canvas', bar = true, children
}: PropsWithChildren<ScreenProps>) {
  const theme = useTheme()
  const styles = useStyles(screenStyles)
  const large = largeTitle && Platform.OS === 'ios'
  // Phones centre the title between the bar's controls, as the mockup does; desktop reads left to right.
  const centred = !theme.desktop && !large
  const maxWidth = width === 'full' ? undefined : width === 'form' ? theme.layout.formWidth : theme.layout.readingWidth
  const column = [styles.column, maxWidth !== undefined && { maxWidth }]
  const heading = !large && (
    <View style={[styles.heading, centred ? styles.headingCentred : styles.headingLeft]}>
      <Text accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={BAR_MAX_SCALE} style={styles.barTitle}>{title}</Text>
      {subtitle !== undefined && <Text numberOfLines={1} maxFontSizeMultiplier={BAR_MAX_SCALE} style={styles.barSubtitle}>{subtitle}</Text>}
    </View>
  )
  return (
    <View style={[styles.screen, surface === 'subtle' && styles.subtle]}>
      {bar && (
        <View style={[styles.bar, theme.desktop && styles.barDesktop]}>
          <View style={styles.side}>{back && <BackButton {...back} />}</View>
          {heading}
          <View style={[styles.side, styles.sideEnd]}>{actions}</View>
        </View>
      )}
      {scroll ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={column}
          keyboardShouldPersistTaps="handled"
          refreshControl={refresh && (
            <RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} tintColor={theme.colors.textTertiary} />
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
    minHeight: 56, paddingHorizontal: t.space.xs, paddingVertical: t.space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.colors.borderSubtle
  },
  barDesktop: { paddingLeft: t.space.xl, paddingRight: t.space.md },
  side: { flexDirection: 'row', alignItems: 'center', gap: t.space.xs },
  sideEnd: { justifyContent: 'flex-end' },
  heading: { flex: 1, minWidth: 0 },
  headingCentred: { alignItems: 'center' },
  headingLeft: { flexDirection: 'row', alignItems: 'baseline', gap: t.space.sm },
  barTitle: { ...t.type.bodyStrong, color: t.colors.textPrimary, flexShrink: 1 },
  barSubtitle: { ...t.type.caption, color: t.colors.textTertiary },
  scroll: { flex: 1 },
  fixed: { minHeight: 0 },
  column: { width: '100%', alignSelf: 'center', padding: t.space.lg, gap: t.space.lg },
  largeTitle: { ...t.type.largeTitle, color: t.colors.textPrimary, paddingTop: t.space.sm }
})

function BackButton({ label, onPress }: { label: string; onPress(): void }) {
  // The mockup's chevron, in ink on every platform; the label is for screen readers.
  return <IconButton icon="back" label={label} onPress={onPress} />
}

// ---------------------------------------------------------------------------------------------
// Icon button

export function IconButton({ icon, label, onPress, disabled = false }: { icon: IconName; label: string; onPress(): void; disabled?: boolean }) {
  const theme = useTheme()
  const [hovered, setHovered] = useState(false)
  const size = theme.desktop ? 32 : theme.hitTarget
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        width: size, height: size, alignItems: 'center', justifyContent: 'center',
        borderRadius: theme.desktop ? theme.radius.md : theme.radius.full,
        backgroundColor: pressed || hovered ? theme.colors.surfacePressed : 'transparent',
        opacity: disabled ? 0.45 : 1
      })}
    >
      <Icon name={icon} color={theme.colors.textPrimary} size={theme.desktop ? 18 : 22} />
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
  icon?: IconName
  disabled?: boolean
  /** Stretch to the container's width: the sidebar's New session. */
  block?: boolean
  accessibilityLabel?: string
}

export function Button({ title, onPress, variant = 'secondary', icon, disabled = false, block = false, accessibilityLabel }: ButtonProps) {
  const theme = useTheme()
  const [hovered, setHovered] = useState(false)
  const { colors } = theme
  const fill = (pressed: boolean): string => {
    const active = pressed || hovered
    switch (variant) {
      case 'primary': return active ? colors.accentFillPressed : colors.accentFill
      case 'secondary': return active ? colors.surfacePressed : 'transparent'
      case 'quiet': return active ? colors.surfacePressed : 'transparent'
      case 'danger': return active ? colors.surfacePressed : colors.dangerSurface
    }
  }
  const ink = variant === 'primary' ? colors.textOnAccent : variant === 'danger' ? colors.dangerText : variant === 'quiet' ? colors.textAccent : colors.textPrimary
  const height = theme.desktop ? 36 : Math.max(40, theme.hitTarget - 4)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      hitSlop={Math.max(0, (theme.hitTarget - height) / 2)}
      style={({ pressed }) => ({
        minHeight: height,
        paddingHorizontal: variant === 'quiet' ? theme.space.md : theme.space.lg + 2,
        borderRadius: theme.radius.full,
        borderWidth: variant === 'secondary' ? 1 : 0,
        borderColor: colors.borderQuiet,
        flexDirection: 'row',
        gap: theme.space.sm,
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: block ? 'stretch' : 'flex-start',
        backgroundColor: fill(pressed),
        // Disabled controls are exempt from WCAG contrast; they fade as a whole.
        opacity: disabled ? 0.45 : 1
      })}
    >
      {icon && <Icon name={icon} color={ink} size={16} />}
      <Text style={[theme.type.label, { color: ink, textAlign: 'center', fontWeight: variant === 'primary' ? '600' : '500' }]}>{title}</Text>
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
        backgroundColor: surface, borderRadius: theme.radius.chip,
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
  /** Names the host in the placeholder on desktop, where the sidebar can switch hosts. */
  hostName?: string
}

const COMPOSER_MAX_LINES = 8

export function Composer({ value, onChangeText, onSend, canSend, editable, hostName }: ComposerProps) {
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
          placeholder={theme.desktop && hostName ? `Message ${hostName}` : 'Message'}
          placeholderTextColor={theme.colors.textTertiary}
          selectionColor={theme.colors.accentFill}
          multiline
          // react-native-web gives a multiline field two rows; the mockup has one, growing as you type.
          {...(theme.desktop ? { numberOfLines: 1 } : {})}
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
          <Icon name="send" color={canSend ? theme.colors.textOnAccent : theme.colors.textTertiary} size={18} strokeWidth={2.2} />
        </Pressable>
      </View>
      {theme.desktop && <Text style={styles.hint}>Enter to send · Shift+Enter for a new line</Text>}
    </View>
  )
}

const composerStyles = (t: Theme) => StyleSheet.create({
  dock: {
    width: '100%', maxWidth: t.layout.readingWidth + 2 * t.space.lg, alignSelf: 'center',
    paddingHorizontal: t.space.lg, paddingBottom: t.desktop ? t.space.lg : t.space.md, paddingTop: t.space.sm, gap: t.space.xs
  },
  card: {
    flexDirection: 'row', alignItems: 'flex-end', gap: t.space.sm,
    backgroundColor: t.colors.surfaceRaised, borderRadius: t.radius.composer,
    borderWidth: 1, borderColor: t.colors.borderSubtle,
    paddingLeft: t.space.lg, paddingRight: 6, paddingVertical: 6
  },
  focused: { borderColor: t.colors.focusRing, boxShadow: `0 0 0 1px ${t.colors.focusRing}` },
  input: { ...t.type.body, color: t.colors.textPrimary, flex: 1, paddingVertical: 7, minHeight: 36 },
  send: { width: 36, height: 36, borderRadius: t.radius.full, alignItems: 'center', justifyContent: 'center' },
  hint: { ...t.type.caption, color: t.colors.textTertiary, textAlign: 'center' }
})

// ---------------------------------------------------------------------------------------------
// Sidebar (desktop)

/** The sidebar's head: the mark, the host and its connection, then New session and search. */
export function SidebarHeader({ hostName, connected, onNew, newDisabled, onHosts }: {
  hostName: string; connected: boolean; onNew(): void; newDisabled: boolean; onHosts(): void
}) {
  const theme = useTheme()
  const styles = useStyles(sidebarStyles)
  return (
    <View style={styles.head}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${hostName}, ${connected ? 'connected' : 'not connected'}. Switch host`} onPress={onHosts} style={({ pressed }) => [styles.host, pressed && styles.pressed]}>
        <Image source={MARK} style={[styles.mark, { tintColor: theme.colors.textPrimary }]} accessibilityIgnoresInvertColors />
        <View style={styles.hostText}>
          <Text numberOfLines={1} style={styles.hostName}>{hostName}</Text>
          <View style={styles.status}>
            <View style={[styles.dot, { backgroundColor: connected ? theme.colors.accentFill : theme.colors.textTertiary }]} />
            <Text style={styles.statusText}>{connected ? 'Connected' : 'Offline'}</Text>
          </View>
        </View>
        <Icon name="chevronDown" color={theme.colors.textTertiary} size={16} />
      </Pressable>
      <Button title="New session" icon="plus" variant="secondary" block onPress={onNew} disabled={newDisabled} />
    </View>
  )
}

/** A compact row for the desktop sidebar: one line, the age at the end. */
export function SidebarRow({ title, meta, selected = false, onPress }: { title: string; meta?: string; selected?: boolean; onPress(): void }) {
  const theme = useTheme()
  const styles = useStyles(sidebarStyles)
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ selected }}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [styles.row, (pressed || hovered) && styles.pressed, selected && styles.selected]}
    >
      <Text numberOfLines={1} style={[styles.rowTitle, selected && styles.rowTitleSelected]}>{title}</Text>
      {meta !== undefined && <Text style={[theme.type.caption, { color: theme.colors.textTertiary }]}>{meta}</Text>}
    </Pressable>
  )
}

export function SectionLabel({ children }: { children: string }) {
  const styles = useStyles(sidebarStyles)
  return <Text accessibilityRole="header" style={styles.section}>{children}</Text>
}

// The maintainer's mark (design 0003 §3): one alpha mask, tinted with the text colour per scheme.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro resolves image assets through require
const MARK = require('../../assets/mark.png') as number

const sidebarStyles = (t: Theme) => StyleSheet.create({
  head: { gap: t.space.md, paddingHorizontal: t.space.md, paddingTop: t.space.lg, paddingBottom: t.space.sm },
  host: { flexDirection: 'row', alignItems: 'center', gap: t.space.sm + 2, minHeight: 40, paddingHorizontal: t.space.sm, borderRadius: t.radius.md },
  mark: { width: 24, height: 24 },
  hostText: { flex: 1, minWidth: 0 },
  hostName: { ...t.type.small, fontWeight: '600', color: t.colors.textPrimary },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { ...t.type.caption, color: t.colors.textTertiary },
  row: { flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingHorizontal: t.space.sm, paddingVertical: t.space.sm, borderRadius: t.radius.md, minHeight: 36 },
  pressed: { backgroundColor: t.colors.surfacePressed },
  selected: { backgroundColor: t.colors.surfaceSelected },
  rowTitle: { ...t.type.small, color: t.colors.textPrimary, flex: 1 },
  rowTitleSelected: { fontWeight: '600' },
  section: { ...t.type.caption, fontWeight: '600', color: t.colors.textTertiary, paddingHorizontal: t.space.sm, paddingTop: t.space.md, paddingBottom: t.space.xs }
})
