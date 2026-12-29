import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { Animated, Dimensions, StyleSheet } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { ListRow } from './ListRow'
import { ThemeProvider } from './theme'
import { useLitRow } from './use-lit-row'

function Rows({ focused }: { focused: boolean }) {
  const [lit, light] = useLitRow(focused)
  return (
    <>
      {['one', 'two'].map(key => (
        <ListRow key={key} title={key} lit={lit === key} onPress={() => light(key)} />
      ))}
    </>
  )
}

const size = (width: number) => ({ width, height: 800, scale: 1, fontScale: 1 })
const resize = (width: number) => act(async () => {
  Dimensions.set({ window: size(width), screen: size(width) })
})
const app = (focused: boolean) => <ThemeProvider><Rows focused={focused} /></ThemeProvider>
const glows = () => screen.getAllByTestId('lit', { includeHiddenElements: true })
  .map(view => Number(StyleSheet.flatten(view.props.style).opacity))

afterEach(() => { vi.restoreAllMocks() })

it('keeps the pressed row lit while its page is open, and fades it once the list is back', async () => {
  const fades: Animated.TimingAnimationConfig[] = []
  const timing = Animated.timing.bind(Animated)
  vi.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    fades.push(config)
    return timing(value, config)
  })
  await resize(400)
  const view = await render(app(true))
  expect(glows()).toEqual([0, 0])

  await fireEvent.press(screen.getByRole('button', { name: 'two' }))
  await view.rerender(app(false))
  expect(glows()).toEqual([0, 1])
  expect(fades).toEqual([])

  await view.rerender(app(true))
  expect(fades).toMatchObject([{ toValue: 0, delay: 250, duration: 100 }])
})

it('lights nothing on a wide window, where no page covers the list', async () => {
  await resize(900)
  await render(app(true))

  await fireEvent.press(screen.getByRole('button', { name: 'two' }))

  expect(glows()).toEqual([0, 0])
})
