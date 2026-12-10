import { render, screen } from '@testing-library/react-native'
import { useColorScheme } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { Mark } from './index'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

// Keep the native SVG host out of the test while its props stay visible: the path carries the
// tint, and the drawing stays out of the accessibility tree (design 0003 §7.3).
vi.mock('react-native-svg', async () => {
  const { View } = await import('react-native')
  return {
    default: (props: React.ComponentProps<typeof View>) => <View testID="mark" {...props} />,
    Path: (props: React.ComponentProps<typeof View>) => <View testID="mark-path" {...props} />,
    Circle: () => null
  }
})

afterEach(() => {
  vi.mocked(useColorScheme).mockReturnValue('light')
})

it.each(['light', 'dark'] as const)('tints the mark with the text colour in %s and hides it', async scheme => {
  vi.mocked(useColorScheme).mockReturnValue(scheme)
  await render(<ThemeProvider><Mark /></ThemeProvider>)

  expect(screen.queryByTestId('mark')).toBeNull()
  expect(screen.getAllByTestId('mark', { includeHiddenElements: true })).toHaveLength(1)
  const svg = screen.getByTestId('mark', { includeHiddenElements: true })
  expect(svg).toHaveProp('width', 24)
  expect(svg).toHaveProp('height', 24)
  expect(svg).toHaveProp('viewBox', '0 0 136 146')
  expect(screen.getByTestId('mark-path', { includeHiddenElements: true })).toHaveProp('fill', colorRoles[scheme].textPrimary)
})

it('takes a size and a colour role', async () => {
  await render(<ThemeProvider><Mark size={40} color="textTertiary" /></ThemeProvider>)

  const svg = screen.getByTestId('mark', { includeHiddenElements: true })
  expect(svg).toHaveProp('width', 40)
  expect(svg).toHaveProp('height', 40)
  expect(screen.getByTestId('mark-path', { includeHiddenElements: true })).toHaveProp('fill', colorRoles.light.textTertiary)
})
