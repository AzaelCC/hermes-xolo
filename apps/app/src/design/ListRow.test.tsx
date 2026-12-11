import { render, screen } from '@testing-library/react-native'
import { Dimensions, Platform } from 'react-native'
import { afterEach, expect, it } from 'vitest'
import { ListRow } from './index'
import { ThemeProvider } from './theme'

const originalPlatform = Platform.OS
const originalWindow = Dimensions.get('window')
const originalScreen = Dimensions.get('screen')

afterEach(() => {
  Object.assign(Platform, { OS: originalPlatform })
  Dimensions.set({ window: originalWindow, screen: originalScreen })
})

function useFontScale(fontScale: number, platform: 'ios' | 'android' | 'web' = 'ios') {
  Object.assign(Platform, { OS: platform })
  Dimensions.set({
    window: { ...originalWindow, fontScale },
    screen: { ...originalScreen, fontScale }
  })
}

const page = (
  <ThemeProvider>
    <ListRow title="Flaky upload test in CI" meta="2m" subtitle="Review the checklist." onPress={() => {}} />
  </ThemeProvider>
)

it.each([1, 1.49] as const)('keeps the age beside the title below 1.5 at %s×', async scale => {
  useFontScale(scale)
  await render(page)
  const title = screen.getByText('Flaky upload test in CI')
  const meta = screen.getByText('2m')

  expect(screen.getByRole('button', { name: 'Flaky upload test in CI, 2m, Review the checklist.' })).toBeOnTheScreen()
  expect(meta.parent).toBe(title.parent)
  expect(title.parent).toHaveStyle({ flexDirection: 'row' })
  expect(title).toHaveStyle({ flex: 1 })
  expect(meta).toHaveStyle({ maxWidth: '40%', textAlign: 'right' })
})

it.each([1.5, 2] as const)('stacks the age under the title from 1.5 at %s×', async scale => {
  useFontScale(scale)
  await render(page)
  const title = screen.getByText('Flaky upload test in CI')
  const meta = screen.getByText('2m')

  expect(screen.getByRole('button', { name: 'Flaky upload test in CI, 2m, Review the checklist.' })).toBeOnTheScreen()
  expect(meta.parent).toBe(title.parent)
  expect(title.parent).toHaveStyle({ flexDirection: 'column', alignItems: 'stretch' })
  expect(title).not.toHaveStyle({ flex: 1 })
  expect(meta).not.toHaveStyle({ maxWidth: '40%', textAlign: 'right' })
})

it('keeps the age beside the title on Android below 1.5 and stacks at 1.5', async () => {
  useFontScale(1.4, 'android')
  const tree = await render(page)
  const title = screen.getByText('Flaky upload test in CI')
  expect(title.parent).toHaveStyle({ flexDirection: 'row' })

  useFontScale(1.5, 'android')
  await tree.rerender(page)
  expect(screen.getByText('Flaky upload test in CI').parent).toHaveStyle({ flexDirection: 'column' })
})

it('never stacks on desktop, where the font scale stays 1', async () => {
  useFontScale(2, 'web')
  await render(page)
  const title = screen.getByText('Flaky upload test in CI')

  expect(title.parent).toHaveStyle({ flexDirection: 'row' })
  expect(screen.getByText('2m')).toHaveStyle({ maxWidth: '40%', textAlign: 'right' })
})
