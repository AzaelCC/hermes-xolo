import { fireEvent, render, screen } from '@testing-library/react-native'
import { useState } from 'react'
import { Platform, useColorScheme } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import * as fontScale from './font-scale'
import { SegmentedControl } from './SegmentedControl'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

const originalPlatform = Platform.OS

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  vi.mocked(useColorScheme).mockReturnValue('light')
  vi.restoreAllMocks()
})

const onChange = vi.fn<(value: string) => void>()

function Harness() {
  const [value, setValue] = useState('sessions')
  return (
    <SegmentedControl label="Session lists" value={value}
      options={[{ value: 'sessions', label: 'Sessions' }, { value: 'archived', label: 'Archived' }]}
      onChange={next => { onChange(next); setValue(next) }} />
  )
}

const mount = () => render(<ThemeProvider><Harness /></ThemeProvider>)
const tab = (name: string) => screen.getByRole('tab', { name })

it.each(['light', 'dark'] as const)('is a tab list whose selected tab is raised in %s', async scheme => {
  vi.mocked(useColorScheme).mockReturnValue(scheme)
  await mount()
  expect(screen.getByLabelText('Session lists')).toHaveProp('accessibilityRole', 'tablist')
  expect(screen.getByRole('tab', { name: 'Sessions', selected: true })).toHaveStyle({
    backgroundColor: colorRoles[scheme].surfaceRaised
  })
  expect(screen.getByRole('tab', { name: 'Archived', selected: false })).not.toHaveStyle({
    backgroundColor: colorRoles[scheme].surfaceRaised
  })

  await fireEvent.press(tab('Archived'))
  expect(onChange).toHaveBeenLastCalledWith('archived')
  expect(screen.getByRole('tab', { name: 'Archived', selected: true })).toBeOnTheScreen()
  expect(screen.getByRole('tab', { name: 'Sessions', selected: false })).toBeOnTheScreen()
})

it.each([
  { os: 'ios', scale: 1, height: 32 },
  { os: 'ios', scale: 3, height: 32 },
  { os: 'android', scale: 2, height: 32 },
  { os: 'web', scale: 1, height: 28 }
] as const)('is at least $height tall on $os at text size $scale, and grows with its text', async ({ os, scale, height }) => {
  Object.assign(Platform, { OS: os })
  vi.spyOn(fontScale, 'useFontScale').mockReturnValue(scale)
  await mount()
  for (const name of ['Sessions', 'Archived']) {
    expect(tab(name)).toHaveStyle({ minHeight: height })
    expect(tab(name)).not.toHaveStyle({ height })
    expect(screen.getByText(name)).not.toHaveProp('numberOfLines')
    expect(screen.getByText(name)).not.toHaveProp('allowFontScaling', false)
  }
})

it('stacks its tabs rather than splitting a word, with corners that still fit one', async () => {
  Object.assign(Platform, { OS: 'ios' })
  vi.spyOn(fontScale, 'useFontScale').mockReturnValue(3)
  await mount()
  // A tab keeps its label's width, so two that do not fit take a line each.
  expect(tab('Archived')).toHaveStyle({ flexBasis: 'auto', flexGrow: 1 })
  // Half of a 24 dp line at 3x and its padding, plus the track's inset.
  expect(screen.getByLabelText('Session lists')).toHaveStyle({ flexWrap: 'wrap', borderRadius: 41 })
})

it('is chosen with Space on desktop', async () => {
  Object.assign(Platform, { OS: 'web' })
  await mount()
  const preventDefault = vi.fn()
  await fireEvent(tab('Archived'), 'keyDown', { nativeEvent: { key: ' ' }, preventDefault })
  expect(onChange).toHaveBeenLastCalledWith('archived')
  expect(preventDefault).toHaveBeenCalledOnce()
})
