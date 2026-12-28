import { act, render, screen } from '@testing-library/react-native'
import { useEffect } from 'react'
import { AccessibilityInfo, Dimensions, Platform, Text, useColorScheme } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { cssVariables } from './css-variables'
import { buildTheme, ThemeProvider, useStyles, useTheme, type Theme } from './theme'
import { colorRoles, fontFamilies, layout, motion, radius, typeScale } from './tokens'

afterEach(() => vi.restoreAllMocks())

it('keeps text at the token sizes when the system text size changes', () => {
  const standard = buildTheme('light', 1, false)
  const larger = buildTheme('light', 2, false)

  expect(larger.fontScale).toBe(2)
  expect(larger.type).toEqual(standard.type)
  expect(larger.type.body).toEqual(typeScale.body)
  expect(larger.type.message).toEqual({ fontSize: 16, lineHeight: 22, fontWeight: '400' })
  expect(larger.type.code).toMatchObject({ fontSize: 13, lineHeight: 20 })
  expect(larger.motion).toMatchObject(motion)
  expect(buildTheme('light', 2, true).motion).toMatchObject({ ...motion, quick: 0, base: 0, travel: 0, slow: 0 })
})

it('keeps only the fast fade under reduce motion and asks the theme for each duration', () => {
  const standard = buildTheme('light', 1, false)
  const reduced = buildTheme('light', 1, true)

  expect(standard.motion).toMatchObject({
    fast: 100, quick: 150, base: 200, travel: 250, slow: 300, easing: motion.easing
  })
  expect(standard.motion.duration('travel', 'move')).toBe(250)
  expect(standard.motion.duration('quick', 'fade')).toBe(150)

  expect(reduced.motion).toMatchObject({ fast: 100, quick: 0, base: 0, travel: 0, slow: 0 })
  expect(reduced.motion.duration('fast', 'fade')).toBe(100)
  expect(reduced.motion.duration('quick', 'fade')).toBe(100)
  expect(reduced.motion.duration('travel', 'move')).toBe(0)
  expect(reduced.motion.duration('quick', 'move')).toBe(0)
  expect(reduced.motion.duration('base', 'move')).toBe(0)
  expect(reduced.motion.duration('slow', 'move')).toBe(0)
})

it('uses desktop fonts, hit targets and unscaled layout on web', () => {
  const originalPlatform = Platform.OS
  Object.assign(Platform, { OS: 'web' })
  try {
    const theme = buildTheme('dark', 2, false)
    expect(theme).toMatchObject({ desktop: true, fontScale: 1, hitTarget: layout.hitTarget.desktop })
    expect(theme.type.body.fontFamily).toBe(fontFamilies.css.text)
    expect(theme.type.code.fontFamily).toBe(fontFamilies.css.mono)
  } finally {
    Object.assign(Platform, { OS: originalPlatform })
  }
})

it.each(['light', 'dark'] as const)('exports the %s theme as CSS variables', scheme => {
  const theme = buildTheme(scheme, 2, false)
  const vars = cssVariables(theme)
  const colors = Object.fromEntries(
    Object.entries(colorRoles[scheme]).map(([role, value]) => [
      `--xolo-color-${role.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()}`,
      value
    ])
  )
  expect(Object.fromEntries(Object.entries(vars).filter(([name]) => name.startsWith('--xolo-color-'))))
    .toEqual(colors)

  for (const [name, style] of Object.entries(typeScale)) {
    const key = name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
    expect(vars[`--xolo-text-${key}`]).toBe(`${style.fontSize / 16}rem`)
    expect(vars[`--xolo-leading-${key}`]).toBe(String(style.lineHeight / style.fontSize))
    expect(vars[`--xolo-weight-${key}`]).toBe(style.fontWeight)
  }
  for (const [name, value] of Object.entries(radius)) {
    expect(vars[`--xolo-radius-${name}`]).toBe(`${value}px`)
  }
  expect(vars).toMatchObject({
    '--xolo-font-text': fontFamilies.css.text,
    '--xolo-font-mono': fontFamilies.css.mono,
    '--xolo-duration-fast': '100ms',
    '--xolo-duration-quick': '150ms',
    '--xolo-duration-base': '200ms',
    '--xolo-duration-travel': '250ms',
    '--xolo-duration-slow': '300ms',
    '--xolo-easing': motion.easing,
    '--xolo-reading-width': '720px'
  })
  expect(cssVariables(buildTheme(scheme, 2, true))).toMatchObject({
    '--xolo-duration-fast': '100ms',
    '--xolo-duration-quick': '0ms',
    '--xolo-duration-base': '0ms',
    '--xolo-duration-travel': '0ms',
    '--xolo-duration-slow': '0ms'
  })
})

it('updates scheme, text size, motion and styles without remounting the tree', async () => {
  const initialMotion = Promise.withResolvers<boolean>()
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockReturnValue(initialMotion.promise)
  let updateMotion: ((enabled: boolean) => void) | undefined
  const removeMotionListener = vi.fn()
  vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_event, listener) => {
    updateMotion = listener
    return { remove: removeMotionListener }
  })
  const systemScheme = vi.mocked(useColorScheme).mockReturnValue('light')

  const window = Dimensions.get('window')
  const initialScreen = Dimensions.get('screen')
  const updateDimensions = (fontScale: number) => Dimensions.set({
    window: { ...window, fontScale },
    screen: { ...initialScreen, fontScale }
  })
  updateDimensions(1)

  const mount = vi.fn()
  const unmount = vi.fn()
  const makeStyles = vi.fn((theme: Theme) => ({ color: theme.colors.textPrimary }))
  function Probe() {
    const theme = useTheme()
    const style = useStyles(makeStyles)
    useEffect(() => {
      mount()
      return unmount
    }, [])
    return <Text testID="theme" style={style}>{`${theme.scheme} ${theme.fontScale} ${theme.motion.base}`}</Text>
  }

  const tree = await render(<ThemeProvider><Probe /></ThemeProvider>)
  try {
    expect(screen.getByText('light 1 200')).toHaveStyle({ color: colorRoles.light.textPrimary })
    systemScheme.mockReturnValue('dark')
    await tree.rerender(<ThemeProvider><Probe /></ThemeProvider>)
    expect(screen.getByText('dark 1 200')).toHaveStyle({ color: colorRoles.dark.textPrimary })
    await act(() => updateDimensions(2))
    expect(screen.getByText('dark 2 200')).toBeOnTheScreen()
    await act(() => updateMotion?.(true))
    expect(screen.getByText('dark 2 0')).toBeOnTheScreen()
    await act(() => initialMotion.resolve(false))
    expect(screen.getByText('dark 2 0')).toBeOnTheScreen()

    expect(makeStyles).toHaveBeenCalledTimes(4)
    expect(mount).toHaveBeenCalledOnce()
    expect(unmount).not.toHaveBeenCalled()
  } finally {
    await tree.unmount()
    systemScheme.mockReturnValue('light')
    Dimensions.set({ window, screen: initialScreen })
  }
  expect(removeMotionListener).toHaveBeenCalledOnce()
})
