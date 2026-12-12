import { fireEvent, render, screen } from '@testing-library/react-native'
import { Platform } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { Button, ConnectionBar } from './index'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

vi.mock('react-native-svg', async () => {
  const { View } = await import('react-native')
  return {
    default: (props: React.ComponentProps<typeof View>) => <View testID="glyph" {...props} />,
    Path: () => null,
    Circle: () => null
  }
})

const originalPlatform = Platform.OS
afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
})

it('draws a full-width warning strip with a live region and its action', async () => {
  Object.assign(Platform, { OS: 'ios' })
  const onRetry = vi.fn()
  await render(
    <ThemeProvider>
      <ConnectionBar
        tone="warning"
        message="Can’t reach Studio Mac. Retrying in 8 s."
        announcement="Can’t reach Studio Mac. Retrying."
      >
        <Button title="Retry now" variant="quiet" onPress={onRetry} />
      </ConnectionBar>
    </ThemeProvider>
  )

  const live = screen.getByTestId('connection-bar-announcement')
  expect(live).toHaveProp('role', 'status')
  expect(live).toHaveProp('accessibilityLiveRegion', 'polite')
  const message = screen.getByTestId('connection-bar-message', { includeHiddenElements: true })
  expect(message.props.children).toBe('Can’t reach Studio Mac. Retrying in 8 s.')
  expect(message).toHaveStyle({ color: colorRoles.light.warningText })
  expect(screen.getByRole('button', { name: 'Retry now' })).toBeOnTheScreen()
  await fireEvent.press(screen.getByRole('button', { name: 'Retry now' }))
  expect(onRetry).toHaveBeenCalledOnce()
})

it('makes sign-in needed an alert and its action primary', async () => {
  Object.assign(Platform, { OS: 'ios' })
  await render(
    <ThemeProvider>
      <ConnectionBar
        tone="danger"
        message="Studio Mac needs you to sign in again."
        announcement="Studio Mac needs you to sign in again."
      >
        <Button title="Sign in" variant="primary" onPress={vi.fn()} />
      </ConnectionBar>
    </ThemeProvider>
  )
  const live = screen.getByTestId('connection-bar-announcement')
  expect(live).toHaveProp('role', 'alert')
  expect(live).toHaveProp('accessibilityLiveRegion', 'assertive')
  expect(screen.getByTestId('connection-bar-message', { includeHiddenElements: true })).toHaveStyle({ color: colorRoles.light.dangerText })
  expect(screen.getByRole('button', { name: 'Sign in' })).toHaveStyle({
    backgroundColor: colorRoles.light.accentFill
  })
})

it('shows an info strip with a spinner and no alert glyph while connecting', async () => {
  await render(
    <ThemeProvider>
      <ConnectionBar
        tone="info"
        message="Connecting to Studio Mac…"
        announcement="Connecting to Studio Mac…"
        busy
      />
    </ThemeProvider>
  )
  expect(screen.getByTestId('connection-bar-message', { includeHiddenElements: true })).toHaveStyle({ color: colorRoles.light.textSecondary })
  expect(screen.queryByTestId('glyph')).toBeNull()
})

it('keeps the live region on the row while the countdown ticks', async () => {
  const { rerender } = await render(
    <ThemeProvider>
      <ConnectionBar
        tone="warning"
        message="Can’t reach Studio Mac. Retrying in 8 s."
        announcement="Can’t reach Studio Mac. Retrying."
      />
    </ThemeProvider>
  )
  expect(screen.getByTestId('connection-bar-announcement').props.children).toBe('Can’t reach Studio Mac. Retrying.')

  await rerender(
    <ThemeProvider>
      <ConnectionBar
        tone="warning"
        message="Can’t reach Studio Mac. Retrying in 7 s."
        announcement="Can’t reach Studio Mac. Retrying."
      />
    </ThemeProvider>
  )
  expect(screen.getByTestId('connection-bar-announcement').props.children).toBe('Can’t reach Studio Mac. Retrying.')
  expect(screen.getByTestId('connection-bar-message', { includeHiddenElements: true }).props.children).toBe('Can’t reach Studio Mac. Retrying in 7 s.')
})

it('paints the warning surface on the strip', async () => {
  await render(
    <ThemeProvider>
      <ConnectionBar tone="warning" message="Offline." announcement="Offline." />
    </ThemeProvider>
  )
  const message = screen.getByTestId('connection-bar-message', { includeHiddenElements: true })
  expect(message).toHaveStyle({ color: colorRoles.light.warningText })
  expect(message.parent?.parent).toHaveStyle({ backgroundColor: colorRoles.light.warningSurface })
})
