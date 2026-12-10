import { fireEvent, render, screen, userEvent, within } from '@testing-library/react-native'
import { Dimensions, Platform, useColorScheme } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import * as fontScale from './font-scale'
import { Composer, Sidebar } from './index'
import { markPath } from './mark-path'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

// Keep the native SVG host out of the component tests while its props stay visible: the mark's
// path carries its tint, the glyphs carry nothing.
vi.mock('react-native-svg', async () => {
  const { View } = await import('react-native')
  return {
    default: (props: React.ComponentProps<typeof View>) => <View testID="svg" {...props} />,
    Path: (props: React.ComponentProps<typeof View>) => <View testID="path" {...props} />,
    Circle: () => null
  }
})

const originalPlatform = Platform.OS
const originalWindow = Dimensions.get('window')
const originalScreen = Dimensions.get('screen')

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  vi.mocked(useColorScheme).mockReturnValue('light')
  Dimensions.set({ window: originalWindow, screen: originalScreen })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(['light', 'dark'] as const)('renders the %s sidebar with focus, selection and actions', async scheme => {
  Object.assign(Platform, { OS: 'web' })
  vi.stubGlobal('window', new EventTarget())
  vi.mocked(useColorScheme).mockReturnValue(scheme)
  const props = {
    hostName: 'Studio Mac',
    connected: scheme === 'light',
    today: [{ id: 'today-1', title: 'Flaky upload test in CI', age: '3 min' }],
    earlier: [{ id: 'earlier-1', title: 'Rust lifetimes question', age: '1 d' }],
    selectedId: 'today-1',
    onSwitchHost: vi.fn(), onNewSession: vi.fn(), onSelectSession: vi.fn(), onSettings: vi.fn()
  }
  await render(<ThemeProvider><Sidebar {...props} /></ThemeProvider>)
  const colors = colorRoles[scheme]

  expect(screen.getByRole('header', { name: 'Today' })).toBeOnTheScreen()
  expect(screen.getByRole('header', { name: 'Earlier' })).toBeOnTheScreen()
  const selected = screen.getByRole('button', { name: 'Flaky upload test in CI, 3 min', selected: true })
  expect(selected).toHaveStyle({ backgroundColor: colors.surfaceSelected })
  const earlier = screen.getByRole('button', { name: 'Rust lifetimes question, 1 d', selected: false })
  await fireEvent(selected, 'hoverIn')
  expect(selected).toHaveStyle({ backgroundColor: colors.surfaceSelected })
  await fireEvent(earlier, 'hoverIn')
  expect(earlier).toHaveStyle({ backgroundColor: colors.surfacePressed })

  const search = screen.getByLabelText('Search sessions')
  expect(search).toHaveProp('readOnly', true)
  expect(search).not.toHaveStyle({ lineHeight: 20 })
  expect(search.parent).toHaveStyle({ borderColor: colors.borderControl })

  const user = userEvent.setup()
  const switcher = screen.getByRole('button', { name: `Switch host, Studio Mac, ${props.connected ? 'Connected' : 'Offline'}` })
  // The mark is the vector, tinted with the text colour, hidden inside the switcher's own name.
  const paths = within(switcher).getAllByTestId('path', { includeHiddenElements: true })
  const marks = paths.filter(path => path.props.d === markPath)
  expect(marks).toHaveLength(1)
  expect(marks[0]).toHaveProp('fill', colors.textPrimary)
  await user.press(switcher)
  await user.press(screen.getByRole('button', { name: 'New session' }))
  await user.press(earlier)
  await user.press(screen.getByRole('button', { name: 'Settings' }))
  expect(props.onSwitchHost).toHaveBeenCalledOnce()
  expect(props.onNewSession).toHaveBeenCalledOnce()
  expect(props.onSelectSession).toHaveBeenCalledExactlyOnceWith('earlier-1')
  expect(props.onSettings).toHaveBeenCalledOnce()
})

it.each([
  { platform: 'web', scale: 1, minHeight: 36, maxHeight: 204 },
  { platform: 'ios', scale: 2, minHeight: 60, maxHeight: 396 },
  { platform: 'android', scale: 2, minHeight: 50, maxHeight: 316 }
] as const)('bounds the $platform composer to one through eight scaled lines', async ({ platform, scale, minHeight, maxHeight }) => {
  Object.assign(Platform, { OS: platform })
  if (platform === 'web') vi.stubGlobal('window', new EventTarget())
  if (platform === 'android') vi.spyOn(fontScale, 'getScaledLineHeight').mockReturnValue(38)
  Dimensions.set({
    window: { ...originalWindow, fontScale: scale },
    screen: { ...originalScreen, fontScale: scale }
  })

  const onSend = vi.fn()
  const onChangeText = vi.fn()
  const page = (value: string) => (
    <ThemeProvider>
      <Composer hostName="Studio Mac" value={value} canSend={value.length > 0} onSend={onSend} onChangeText={onChangeText} />
    </ThemeProvider>
  )
  const { rerender } = await render(page(''))
  const input = screen.getByLabelText('Message')
  expect(input).toHaveStyle({ lineHeight: 24, fontSize: 16, minHeight, maxHeight, paddingVertical: 6 })
  // Native TextInput supplies its own semantics. Android rejects the explicit textbox role.
  expect(input).not.toHaveProp('accessibilityRole')
  expect(input).toHaveProp('multiline', true)
  expect(input).toHaveProp('scrollEnabled', true)
  if (platform === 'web') {
    expect(input).toHaveProp('rows', 1)
    expect(screen.getByPlaceholderText('Message Studio Mac')).toBeOnTheScreen()
    expect(screen.getByText('Enter to send · Shift+Enter for a new line')).toBeOnTheScreen()
  } else {
    expect(screen.getByPlaceholderText('Message')).toBeOnTheScreen()
    expect(screen.queryByText(/Enter to send/)).toBeNull()
  }

  const { borderSubtle, focusRing, surfacePressed, accentFill } = colorRoles.light
  expect(input.parent).toHaveStyle({ borderColor: borderSubtle })
  await fireEvent(input, 'focus')
  expect(input.parent).toHaveStyle({ borderColor: focusRing, boxShadow: `0 0 0 1px ${focusRing}` })
  await fireEvent(input, 'blur')
  expect(input.parent).toHaveStyle({ borderColor: borderSubtle })

  const user = userEvent.setup()
  const disabled = screen.getByRole('button', { name: 'Send', disabled: true })
  expect(disabled).toHaveStyle({ backgroundColor: surfacePressed })
  await user.press(disabled)
  expect(onSend).not.toHaveBeenCalled()
  await fireEvent.changeText(input, 'First line\nSecond line')
  expect(onChangeText).toHaveBeenCalledExactlyOnceWith('First line\nSecond line')
  await rerender(page('First line\nSecond line'))
  const enabled = screen.getByRole('button', { name: 'Send', disabled: false })
  expect(enabled).toHaveStyle({ backgroundColor: accentFill })
  await user.press(enabled)
  expect(onSend).toHaveBeenCalledOnce()
})
