import { fireEvent, render, screen } from '@testing-library/react-native'
import { Dimensions, Platform, useColorScheme } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { ListRow, Sidebar, type RowState } from './index'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

vi.mock('react-native-svg', () => ({ default: () => null, Path: () => null, Circle: () => null }))

const originalPlatform = Platform.OS
const originalWindow = Dimensions.get('window')
const originalScreen = Dimensions.get('screen')

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  Dimensions.set({ window: originalWindow, screen: originalScreen })
  vi.mocked(useColorScheme).mockReturnValue('light')
  vi.unstubAllGlobals()
})

const running: RowState = { tone: 'neutral', label: 'Running', name: 'running' }
const waiting: RowState = { tone: 'warning', label: 'Needs you', name: 'needs your answer' }

/** The pill is the view around its label. */
const pill = (label: string) => screen.getByText(label).parent

function setPlatform(platform: 'ios' | 'web', fontScale = 1) {
  Object.assign(Platform, { OS: platform })
  if (platform === 'web') vi.stubGlobal('window', new EventTarget())
  Dimensions.set({ window: { ...originalWindow, fontScale }, screen: { ...originalScreen, fontScale } })
}

it.each(['light', 'dark'] as const)('takes the age’s place in a %s list row, in its name', async scheme => {
  setPlatform('web')
  vi.mocked(useColorScheme).mockReturnValue(scheme)
  const colors = colorRoles[scheme]
  const row = (selected: boolean) => (
    <ThemeProvider>
      <ListRow title="Flaky upload test" meta="3 min" state={running} subtitle="The retry." selected={selected}
        onPress={() => {}} />
      <ListRow title="Sync worker" meta="5 h" state={waiting} selected={selected} onPress={() => {}} />
    </ThemeProvider>
  )
  const { rerender } = await render(row(false))

  const first = screen.getByRole('button', { name: 'Flaky upload test, running, The retry.' })
  expect(screen.getByRole('button', { name: 'Sync worker, needs your answer' })).toBeOnTheScreen()
  expect(screen.queryByText('3 min')).toBeNull()
  expect(pill('Running')).toHaveStyle({ backgroundColor: colors.surfacePressed, paddingHorizontal: 8 })
  expect(screen.getByText('Running')).toHaveStyle({ color: colors.textSecondary, fontWeight: '600' })
  expect(pill('Needs you')).toHaveStyle({ backgroundColor: colors.warningSurface })
  expect(screen.getByText('Needs you')).toHaveStyle({ color: colors.warningText })

  // On a filled row the neutral pill takes the raised fill; the warning one keeps its own.
  await fireEvent(first, 'hoverIn')
  expect(pill('Running')).toHaveStyle({ backgroundColor: colors.surfaceRaised })
  await fireEvent(first, 'hoverOut')
  await rerender(row(true))
  expect(pill('Running')).toHaveStyle({ backgroundColor: colors.surfaceRaised })
  expect(pill('Needs you')).toHaveStyle({ backgroundColor: colors.warningSurface })
})

it('takes the age’s place in a sidebar row, hovered and selected', async () => {
  setPlatform('web')
  const colors = colorRoles.light
  const sidebar = (selectedId?: string) => (
    <ThemeProvider>
      <Sidebar hostName="Studio Mac" connected earlier={[]} selectedId={selectedId}
        today={[{ id: 'a', title: 'Flaky upload test', age: '3 min', state: running }]}
        onSwitchHost={() => {}} onNewSession={() => {}} onSelectSession={() => {}} />
    </ThemeProvider>
  )
  const { rerender } = await render(sidebar())
  const row = screen.getByRole('button', { name: 'Flaky upload test, running' })
  expect(screen.queryByText('3 min')).toBeNull()
  expect(pill('Running')).toHaveStyle({ backgroundColor: colors.surfacePressed })
  await fireEvent(row, 'hoverIn')
  expect(pill('Running')).toHaveStyle({ backgroundColor: colors.surfaceRaised })
  await fireEvent(row, 'hoverOut')
  await rerender(sidebar('a'))
  expect(pill('Running')).toHaveStyle({ backgroundColor: colors.surfaceRaised })
})

it('stacks under the title from 1.5×, in both rows', async () => {
  setPlatform('ios', 1.5)
  await render(
    <ThemeProvider>
      <ListRow title="Phone row" state={running} onPress={() => {}} />
      <Sidebar hostName="Studio Mac" connected earlier={[]}
        today={[{ id: 'a', title: 'Tablet row', age: '3 min', state: waiting }]}
        onSwitchHost={() => {}} onNewSession={() => {}} onSelectSession={() => {}} />
    </ThemeProvider>
  )
  expect(screen.getByText('Phone row').parent).toHaveStyle({ flexDirection: 'column' })
  expect(pill('Running')).toHaveStyle({ alignSelf: 'flex-start' })
  expect(screen.getByRole('button', { name: 'Tablet row, needs your answer' })).toHaveStyle({ flexDirection: 'column' })
  expect(screen.getByText('Tablet row')).not.toHaveStyle({ flex: 1 })
  expect(pill('Needs you')).toHaveStyle({ alignSelf: 'flex-start' })
})
