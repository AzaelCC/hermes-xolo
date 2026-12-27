import { fireEvent, render, screen, userEvent, within } from '@testing-library/react-native'
import { Dimensions, Platform, useColorScheme } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import * as fontScale from './font-scale'
import { Composer, EmptyState, Sidebar, Text } from './index'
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
  expect(selected).toHaveProp('aria-current', 'page')
  const earlier = screen.getByRole('button', { name: 'Rust lifetimes question, 1 d', selected: false })
  expect(earlier).not.toHaveProp('aria-current')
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

const bare = {
  hostName: 'Studio Mac', connected: true, today: [{ id: 'a', title: 'Untitled session', age: '' }], earlier: [],
  onSwitchHost: vi.fn(), onNewSession: vi.fn(), onSelectSession: vi.fn()
}

it('refreshes from a button and Mod+R in the desktop sidebar, with no Settings to offer', async () => {
  Object.assign(Platform, { OS: 'web' })
  const host = new EventTarget()
  vi.stubGlobal('window', host)
  const onRefresh = vi.fn()
  const onNewSession = vi.fn()
  const page = (refreshing: boolean) => (
    <ThemeProvider>
      <Sidebar {...bare} onNewSession={onNewSession} newSessionDisabled refresh={{ refreshing, onRefresh }}>
        <Text>Connecting…</Text>
      </Sidebar>
    </ThemeProvider>
  )
  const { rerender, unmount } = await render(page(false))
  const pressR = () => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'r', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, repeat: false
    })
    host.dispatchEvent(event)
    return event
  }

  expect(screen.getByText('Connecting…')).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull()
  // A session with no time reads as its title alone.
  expect(screen.getByRole('button', { name: 'Untitled session' })).toBeOnTheScreen()
  const user = userEvent.setup()
  await user.press(screen.getByRole('button', { name: 'New session', disabled: true }))
  expect(onNewSession).not.toHaveBeenCalled()

  await user.press(screen.getByRole('button', { name: 'Refresh' }))
  expect(pressR().defaultPrevented).toBe(true)
  expect(onRefresh).toHaveBeenCalledTimes(2)

  await rerender(page(true))
  expect(screen.getByRole('button', { name: 'Refresh', disabled: true })).toBeOnTheScreen()
  pressR()
  expect(onRefresh).toHaveBeenCalledTimes(2)
  await unmount()
  expect(pressR().defaultPrevented).toBe(false)
})

it.each([['ios', 44], ['android', 48]] as const)('pulls to refresh the %s tablet sidebar at the platform’s hit target', async (platform, target) => {
  Object.assign(Platform, { OS: platform })
  const onRefresh = vi.fn()
  await render(<ThemeProvider><Sidebar {...bare} refresh={{ refreshing: false, onRefresh }} /></ThemeProvider>)

  expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
  const row = screen.getByRole('button', { name: 'Untitled session' })
  expect(row).toHaveStyle({ minHeight: target })
  let node = row.parent
  while (node && !node.props.refreshControl) node = node.parent
  node?.props.refreshControl.props.onRefresh()
  expect(onRefresh).toHaveBeenCalledOnce()
})

it('shows a draft notice and reports blur, including the desktop window losing focus', async () => {
  Object.assign(Platform, { OS: 'web' })
  const hostWindow = new EventTarget()
  vi.stubGlobal('window', hostWindow)
  const onBlur = vi.fn()
  await render(
    <ThemeProvider>
      <Composer
        hostName="Studio Mac"
        value=""
        canSend={false}
        notice="This draft isn't saved on the device."
        onBlur={onBlur}
        onSend={vi.fn()}
        onChangeText={vi.fn()}
      />
    </ThemeProvider>
  )
  expect(screen.getByText("This draft isn't saved on the device.")).toBeOnTheScreen()
  await fireEvent(screen.getByLabelText('Message'), 'blur')
  expect(onBlur).toHaveBeenCalledOnce()
  hostWindow.dispatchEvent(new Event('blur'))
  expect(onBlur).toHaveBeenCalledTimes(2)
})

it('takes no text while there is no session to write to', async () => {
  await render(
    <ThemeProvider>
      <Composer hostName="Studio Mac" value="" canSend={false} editable={false} onSend={vi.fn()} onChangeText={vi.fn()} />
    </ThemeProvider>
  )
  const input = screen.getByLabelText('Message')
  expect(input).toHaveProp('editable', false)
  expect(input).toHaveProp('accessibilityState', { disabled: true })
})

it('shows the mark over what an empty state says', async () => {
  await render(<ThemeProvider><EmptyState message="No sessions yet." /></ThemeProvider>)
  expect(screen.getByText('No sessions yet.')).toBeOnTheScreen()
  const marks = screen.getAllByTestId('path', { includeHiddenElements: true })
  expect(marks.map(path => path.props.d)).toContain(markPath)
})
