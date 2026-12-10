import { fireEvent, render, screen, userEvent } from '@testing-library/react-native'
import { Platform, useColorScheme } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { Banner, Button, Fret, Icon, IconButton, ListRow, Notice, Screen, SwitchRow, Text, TextField } from './index'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

// Keep the native SVG host out of the component tests while checking the glyphs' accessibility props.
vi.mock('react-native-svg', async () => {
  const { View } = await import('react-native')
  return {
    default: (props: React.ComponentProps<typeof View>) => <View testID="glyph" {...props} />,
    Circle: () => null,
    Path: () => null
  }
})

const originalPlatform = Platform.OS
afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  vi.mocked(useColorScheme).mockReturnValue('light')
  vi.unstubAllGlobals()
})

it.each(['light', 'dark'] as const)('renders the shared components in %s with accessible names and state', async scheme => {
  Object.assign(Platform, { OS: 'ios' })
  vi.mocked(useColorScheme).mockReturnValue(scheme)
  const colors = colorRoles[scheme]
  const onPress = vi.fn()
  const onToggle = vi.fn()
  const onChangeText = vi.fn()

  await render(
    <ThemeProvider>
      <Screen title="Sessions" subtitle="Studio" back={{ label: 'Back to hosts', onPress }}
        actions={<IconButton icon="more" label="Options" onPress={onPress} disabled />}>
        <Button title="New session" icon="plus" variant="primary" onPress={onPress} block />
        <Button title="Cancel" onPress={onPress} disabled />
        <Button title="Refresh list" variant="quiet" onPress={onPress} />
        <Button title="Remove host" variant="danger" onPress={onPress} />
        <ListRow title="Release planning" subtitle="Review the checklist." meta="2m" selected onPress={onPress} />
        <ListRow title="Locked host" disabled onPress={onPress} />
        <Text variant="caption" tone="danger">Could not save.</Text>
        <TextField label="Host address" error="Enter an address." onChangeText={onChangeText} />
        <TextField label="Host name" value="Studio" editable={false} readOnly={false} />
        <SwitchRow label="Keep awake" value onValueChange={onToggle} />
        <SwitchRow label="Auto-connect" value={false} onValueChange={onToggle} disabled />
        <Banner message="Connected to Studio." />
        <Banner tone="warning" message="Connection is slow." />
        <Banner tone="danger" message="Connection lost.">
          <Button title="Retry" onPress={onPress} />
        </Banner>
        <Notice>Offline.</Notice>
        <Icon name="step" />
        <Fret />
      </Screen>
    </ThemeProvider>
  )

  const heading = screen.getByRole('header', { name: 'Sessions' })
  expect(heading).toHaveProp('maxFontSizeMultiplier', 2)
  expect(heading).toHaveStyle({ color: colors.textPrimary })
  expect(screen.getByText('Studio')).toHaveProp('maxFontSizeMultiplier', 2)
  const back = screen.getByRole('button', { name: 'Back to hosts', disabled: false })
  expect(back).toHaveStyle({ width: 44, height: 44 })
  const options = screen.getByRole('button', { name: 'Options', disabled: true })
  const primary = screen.getByRole('button', { name: 'New session', disabled: false })
  expect(primary).toHaveStyle({ backgroundColor: colors.accentFill, alignSelf: 'stretch', minHeight: 40 })
  expect(primary).not.toHaveStyle({ height: 40 })
  const secondary = screen.getByRole('button', { name: 'Cancel', disabled: true })
  expect(secondary).toHaveStyle({ borderColor: colors.borderQuiet, opacity: 0.45 })
  expect(screen.getByText('Refresh list')).toHaveStyle({ color: colors.textAccent })
  expect(screen.getByRole('button', { name: 'Remove host' })).toHaveStyle({ backgroundColor: colors.dangerSurface })
  const row = screen.getByRole('button', { name: 'Release planning, 2m, Review the checklist.', selected: true })
  expect(row).toHaveStyle({ backgroundColor: colors.surfaceSelected })
  expect(screen.getByText('Review the checklist.')).toHaveProp('numberOfLines', 2)
  const locked = screen.getByRole('button', { name: 'Locked host', disabled: true })
  expect(locked).toHaveStyle({ opacity: 0.45 })
  expect(screen.getByText('Could not save.')).toHaveStyle({ color: colors.dangerText, fontSize: 12 })

  const address = screen.getByLabelText('Host address')
  expect(address).not.toHaveProp('accessibilityRole')
  expect(address).toHaveProp('accessibilityState', { disabled: false })
  expect(address).toHaveStyle({ borderColor: colors.borderControl, backgroundColor: colors.canvas })
  expect(address).not.toHaveStyle({ lineHeight: 24 })
  await fireEvent(address, 'focus')
  expect(address).toHaveStyle({ borderColor: colors.focusRing, boxShadow: `0 0 0 1px ${colors.focusRing}` })
  await fireEvent.changeText(address, 'example.test')
  expect(onChangeText).toHaveBeenCalledWith('example.test')
  expect(screen.getByText('Enter an address.')).toHaveStyle({ color: colors.dangerText })
  expect(screen.getByLabelText('Host name')).toHaveProp('editable', false)

  const enabledSwitch = screen.getByRole('switch', { name: 'Keep awake', checked: true, disabled: false })
  const disabledSwitch = screen.getByRole('switch', { name: 'Auto-connect', checked: false, disabled: true })
  expect(enabledSwitch).toBeEnabled()
  await fireEvent(disabledSwitch, 'valueChange', true)
  expect(onToggle).not.toHaveBeenCalled()
  await fireEvent(enabledSwitch, 'valueChange', false)
  expect(onToggle).toHaveBeenCalledExactlyOnceWith(false)

  expect(screen.getByRole('text', { name: 'Connected to Studio.' })).toHaveProp('accessibilityLiveRegion', 'polite')
  expect(screen.getByRole('text', { name: 'Connection is slow.' })).toHaveStyle({ color: colors.warningText })
  expect(screen.getByRole('alert', { name: 'Connection lost.' })).toHaveProp('accessibilityLiveRegion', 'polite')
  expect(screen.getByRole('alert', { name: 'Offline.' })).toHaveStyle({ color: colors.dangerText })
  expect(screen.getByRole('button', { name: 'Retry' })).toBeOnTheScreen()
  expect(screen.queryByTestId('glyph')).toBeNull()
  expect(screen.getAllByTestId('glyph', { includeHiddenElements: true })).toHaveLength(5)

  const user = userEvent.setup()
  await user.press(options)
  await user.press(secondary)
  await user.press(locked)
  expect(onPress).not.toHaveBeenCalled()
  await user.press(primary)
  expect(onPress).toHaveBeenCalledOnce()
})

it('disables the bar back control while a form is saving', async () => {
  const onPress = vi.fn()
  await render(
    <ThemeProvider><Screen title="Edit host" back={{ label: 'Cancel', onPress, disabled: true }} /></ThemeProvider>
  )
  const back = screen.getByRole('button', { name: 'Cancel', disabled: true })
  await userEvent.setup().press(back)
  expect(onPress).not.toHaveBeenCalled()
})

it('keeps the Android text field labelled, editable and focusable without an explicit role', async () => {
  Object.assign(Platform, { OS: 'android' })
  const onChangeText = vi.fn()
  const onFocus = vi.fn()
  const onBlur = vi.fn()
  await render(
    <ThemeProvider>
      <TextField label="Host address" hint="For example, 192.168.1.2." onChangeText={onChangeText}
        onFocus={onFocus} onBlur={onBlur} />
    </ThemeProvider>
  )

  const input = screen.getByLabelText('Host address')
  expect(input).not.toHaveProp('accessibilityRole')
  expect(input).toHaveProp('accessibilityHint', 'For example, 192.168.1.2.')
  await fireEvent(input, 'focus')
  expect(onFocus).toHaveBeenCalledOnce()
  expect(input).toHaveStyle({ borderColor: colorRoles.light.focusRing })
  await fireEvent.changeText(input, '192.168.1.20')
  expect(onChangeText).toHaveBeenCalledWith('192.168.1.20')
  await fireEvent(input, 'blur')
  expect(onBlur).toHaveBeenCalledOnce()
})

it('puts an iOS list title below the bar and caps its scale even when content owns its scrolling', async () => {
  Object.assign(Platform, { OS: 'ios' })
  await render(
    <ThemeProvider><Screen title="Hosts" largeTitle scroll={false} subtitle="Studio" /></ThemeProvider>
  )
  expect(screen.getByRole('header', { name: 'Hosts' })).toHaveProp('maxFontSizeMultiplier', 2)
  expect(screen.getByRole('header', { name: 'Hosts' })).toHaveStyle({ fontSize: 28 })
  expect(screen.queryByText('Studio')).toBeNull()
})

it('uses desktop bar and hover behaviour and keeps refreshing controls disabled', async () => {
  Object.assign(Platform, { OS: 'web' })
  vi.stubGlobal('window', new EventTarget())
  const onRefresh = vi.fn()
  await render(
    <ThemeProvider>
      <Screen title="Hosts" largeTitle subtitle="Studio" refresh={{ refreshing: true, onRefresh }}
        actions={<IconButton icon="more" label="Options" onPress={vi.fn()} />}>
        <ListRow title="Studio" selected onPress={vi.fn()} />
      </Screen>
    </ThemeProvider>
  )
  expect(screen.getByRole('header', { name: 'Hosts' })).toHaveStyle({ fontSize: 16 })
  expect(screen.getAllByText('Studio')).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Options' })).toHaveStyle({ width: 32, height: 32 })
  const row = screen.getByRole('button', { name: 'Studio', selected: true })
  await fireEvent(row, 'hoverIn')
  expect(row).toHaveStyle({ backgroundColor: colorRoles.light.surfacePressed })
  await fireEvent(row, 'hoverOut')
  expect(row).toHaveStyle({ backgroundColor: colorRoles.light.surfaceSelected })
  await userEvent.setup().press(screen.getByRole('button', { name: 'Refresh', disabled: true }))
  expect(onRefresh).not.toHaveBeenCalled()
})

it('refreshes in place with Mod+R and removes the shortcut when the screen unmounts', async () => {
  Object.assign(Platform, { OS: 'web' })
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  const onRefresh = vi.fn()
  const page = (refreshing: boolean) => (
    <ThemeProvider><Screen title="Hosts" refresh={{ refreshing, onRefresh }} /></ThemeProvider>
  )
  const { rerender, unmount } = await render(page(false))

  function pressR(modifiers: Partial<KeyboardEvent> = {}) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'r', ctrlKey: true, ...modifiers
    })
    target.dispatchEvent(event)
    return event
  }

  expect(pressR({ shiftKey: true }).defaultPrevented).toBe(false)
  expect(pressR({ altKey: true }).defaultPrevented).toBe(false)
  expect(pressR({ ctrlKey: false }).defaultPrevented).toBe(false)
  expect(onRefresh).not.toHaveBeenCalled()
  expect(pressR().defaultPrevented).toBe(true)
  expect(pressR({ ctrlKey: false, metaKey: true }).defaultPrevented).toBe(true)
  expect(onRefresh).toHaveBeenCalledTimes(2)

  expect(pressR({ repeat: true }).defaultPrevented).toBe(true)
  await rerender(page(true))
  expect(pressR().defaultPrevented).toBe(true)
  expect(onRefresh).toHaveBeenCalledTimes(2)
  await unmount()
  expect(pressR().defaultPrevented).toBe(false)
  expect(onRefresh).toHaveBeenCalledTimes(2)
})
