// Variant B (spike #3, second run): the session chrome in Uniwind classes, with react-native-reusables'
// Button and Text restyled to the mockup. Same props as variant A (design/components-stylesheet.tsx),
// so the screens do not change. Throwaway.
import { useState, type PropsWithChildren, type ReactNode } from 'react'
import { Image, Platform, Pressable, ScrollView, TextInput, View } from 'react-native'
import { useCSSVariable, withUniwind } from 'uniwind'
import { Icon as RawIcon, type IconName } from '../design/icons'
import { useTheme } from '../design/theme'
import { Button as UiButton } from './ui/button'
import { Text } from './ui/text'
import { cn } from './utils'

// Icons take a colour prop; withUniwind turns it into a class (colorClassName="text-ink").
const Icon = withUniwind(RawIcon, { color: { fromClassName: 'colorClassName', styleProperty: 'color' } })

const BAR_MAX_SCALE = 2

interface ScreenProps {
  title: string
  subtitle?: string
  largeTitle?: boolean
  back?: { label: string; onPress(): void }
  actions?: ReactNode
  width?: 'reading' | 'form' | 'full'
  scroll?: boolean
  refresh?: { refreshing: boolean; onRefresh(): void }
  surface?: 'canvas' | 'subtle'
  bar?: boolean
}

export function Screen({
  title, subtitle, largeTitle = false, back, actions, width = 'reading', scroll = true, surface = 'canvas', bar = true, children
}: PropsWithChildren<ScreenProps>) {
  const desktop = Platform.OS === 'web'
  const large = largeTitle && Platform.OS === 'ios'
  const centred = !desktop && !large
  const column = cn('w-full self-center gap-4 p-4', width === 'reading' && 'max-w-[720px]', width === 'form' && 'max-w-[560px]')
  return (
    <View className={cn('flex-1', surface === 'subtle' ? 'bg-subtle' : 'bg-canvas')}>
      {bar && (
        <View className={cn('min-h-14 flex-row items-center gap-1 border-b border-hairline px-1 py-1', desktop && 'pl-6 pr-3')}>
          <View className="flex-row items-center gap-1">{back && <IconButton icon="back" label={back.label} onPress={back.onPress} />}</View>
          {!large && (
            <View className={cn('min-w-0 flex-1', centred ? 'items-center' : 'flex-row items-baseline gap-2')}>
              <Text role="heading" numberOfLines={1} maxFontSizeMultiplier={BAR_MAX_SCALE} className="shrink text-base font-semibold text-ink">{title}</Text>
              {subtitle !== undefined && <Text numberOfLines={1} maxFontSizeMultiplier={BAR_MAX_SCALE} className="text-xs text-ink-muted">{subtitle}</Text>}
            </View>
          )}
          <View className="flex-row items-center justify-end gap-1">{actions}</View>
        </View>
      )}
      {scroll ? (
        <ScrollView className="flex-1" contentContainerClassName={column} keyboardShouldPersistTaps="handled">
          {large && <Text role="heading" maxFontSizeMultiplier={BAR_MAX_SCALE} className="pt-2 text-[28px] font-semibold leading-[34px] text-ink">{title}</Text>}
          {children}
        </ScrollView>
      ) : (
        <View className="min-h-0 flex-1">{children}</View>
      )}
    </View>
  )
}

export function IconButton({ icon, label, onPress, disabled = false }: { icon: IconName; label: string; onPress(): void; disabled?: boolean }) {
  const desktop = Platform.OS === 'web'
  const [hovered, setHovered] = useState(false)
  // Uniwind ignores hover: on native and in its free version, so hover is Pressable state, as in A.
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      className={cn(
        'items-center justify-center active:bg-pressed',
        desktop ? 'h-8 w-8 rounded-md' : 'h-11 w-11 rounded-full',
        hovered && 'bg-pressed',
        disabled && 'opacity-45'
      )}
    >
      <Icon name={icon} colorClassName="text-ink" size={desktop ? 18 : 22} />
    </Pressable>
  )
}

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'

const BUTTON: Record<ButtonVariant, { ui: 'default' | 'outline' | 'ghost' | 'destructive'; box: string; ink: string; icon: string }> = {
  primary: { ui: 'default', box: 'bg-accent-fill active:bg-accent-pressed', ink: 'text-on-accent font-semibold', icon: 'text-on-accent' },
  secondary: { ui: 'outline', box: 'border border-quiet bg-transparent active:bg-pressed dark:border-quiet dark:bg-transparent', ink: 'text-ink', icon: 'text-ink' },
  quiet: { ui: 'ghost', box: 'bg-transparent px-3 active:bg-pressed', ink: 'text-link', icon: 'text-link' },
  danger: { ui: 'destructive', box: 'bg-danger-surface active:bg-pressed', ink: 'text-danger', icon: 'text-danger' }
}

export function Button({ title, onPress, variant = 'secondary', icon, disabled = false, block = false, accessibilityLabel }: {
  title: string; onPress(): void; variant?: ButtonVariant; icon?: IconName; disabled?: boolean; block?: boolean; accessibilityLabel?: string
}) {
  const desktop = Platform.OS === 'web'
  const look = BUTTON[variant]
  return (
    <UiButton
      variant={look.ui}
      accessibilityLabel={accessibilityLabel ?? title}
      disabled={disabled}
      onPress={onPress}
      // The reusables button is shadcn's: rounded-md, h-10, shadow. The mockup's is a pill.
      className={cn('rounded-full px-[18px] shadow-none', desktop ? 'h-9' : 'h-10', look.box, block ? 'self-stretch' : 'self-start', disabled && 'opacity-45')}
    >
      {icon && <Icon name={icon} colorClassName={look.icon} size={16} />}
      <Text className={cn('text-[15px]', look.ink)}>{title}</Text>
    </UiButton>
  )
}

export function Composer({ value, onChangeText, onSend, canSend, editable, hostName }: {
  value: string; onChangeText(text: string): void; onSend(): void; canSend: boolean; editable: boolean; hostName?: string
}) {
  const desktop = Platform.OS === 'web'
  const theme = useTheme()
  const [focused, setFocused] = useState(false)
  // placeholderTextColor is a colour prop: read the variable rather than wrap TextInput.
  const placeholder = useCSSVariable('--color-ink-muted')
  const lineHeight = 24 * theme.fontScale
  return (
    <View className={cn('w-full max-w-[752px] gap-1 self-center px-4 pt-2', desktop ? 'pb-4' : 'pb-3')}>
      <View className={cn('flex-row items-end gap-2 rounded-composer border bg-raised py-1.5 pl-4 pr-1.5', focused ? 'border-focus' : 'border-hairline')}>
        <TextInput
          accessibilityLabel="Message"
          placeholder={desktop && hostName ? `Message ${hostName}` : 'Message'}
          placeholderTextColor={typeof placeholder === 'string' ? placeholder : undefined}
          multiline
          {...(desktop ? { numberOfLines: 1 } : {})}
          value={value}
          onChangeText={onChangeText}
          editable={editable}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className={cn('min-h-9 flex-1 py-[7px] text-base leading-6 text-ink', desktop && 'resize-none outline-none')}
          style={{ maxHeight: lineHeight * 8 + 16 }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          disabled={!canSend}
          onPress={onSend}
          hitSlop={4}
          className={cn('h-9 w-9 items-center justify-center rounded-full', canSend ? 'bg-accent-fill active:bg-accent-pressed' : 'bg-pressed')}
        >
          <Icon name="send" colorClassName={canSend ? 'text-on-accent' : 'text-ink-muted'} size={18} strokeWidth={2.2} />
        </Pressable>
      </View>
      {desktop && <Text className="text-center text-xs text-ink-muted">Enter to send · Shift+Enter for a new line</Text>}
    </View>
  )
}

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro resolves image assets through require
const MARK = require('../../assets/mark.png') as number

export function SidebarHeader({ hostName, connected, onNew, newDisabled, onHosts }: {
  hostName: string; connected: boolean; onNew(): void; newDisabled: boolean; onHosts(): void
}) {
  // tintColor has no utility class: read the variable.
  const ink = useCSSVariable('--color-ink')
  return (
    <View className="gap-3 px-3 pb-2 pt-4">
      <Pressable accessibilityRole="button" accessibilityLabel={`${hostName}, ${connected ? 'connected' : 'not connected'}. Switch host`} onPress={onHosts} className="min-h-10 flex-row items-center gap-2.5 rounded-md px-2 active:bg-pressed">
        <Image source={MARK} style={{ width: 24, height: 24, tintColor: typeof ink === 'string' ? ink : undefined }} accessibilityIgnoresInvertColors />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-sm font-semibold text-ink">{hostName}</Text>
          <View className="flex-row items-center gap-[5px]">
            <View className={cn('h-1.5 w-1.5 rounded-full', connected ? 'bg-accent-fill' : 'bg-ink-muted')} />
            <Text className="text-xs text-ink-muted">{connected ? 'Connected' : 'Offline'}</Text>
          </View>
        </View>
        <Icon name="chevronDown" colorClassName="text-ink-muted" size={16} />
      </Pressable>
      <Button title="New session" icon="plus" variant="secondary" block onPress={onNew} disabled={newDisabled} />
    </View>
  )
}

export function SidebarRow({ title, meta, selected = false, onPress }: { title: string; meta?: string; selected?: boolean; onPress(): void }) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ selected }}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      className={cn('min-h-9 flex-row items-center gap-2 rounded-md px-2 py-2 active:bg-pressed', hovered && 'bg-pressed', selected && 'bg-selected')}
    >
      <Text numberOfLines={1} className={cn('flex-1 text-sm text-ink', selected && 'font-semibold')}>{title}</Text>
      {meta !== undefined && <Text className="text-xs text-ink-muted">{meta}</Text>}
    </Pressable>
  )
}

export function SectionLabel({ children }: { children: string }) {
  return <Text role="heading" className="px-2 pb-1 pt-3 text-xs font-semibold text-ink-muted">{children}</Text>
}
