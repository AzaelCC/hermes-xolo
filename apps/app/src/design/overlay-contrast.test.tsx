import { fireEvent, render, screen } from '@testing-library/react-native'
import { createRef, useState } from 'react'
import { Dimensions, Platform, useColorScheme } from 'react-native'
import type { TestInstance } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { Button, Dialog, IconButton, Menu, ActionSheet, type ActionItem, type ViewRef } from './index'
import { asPlatform, fingerDown, isListed, styleOf, surfaceOf, withRole } from './overlay-test-support'
import { ThemeProvider } from './theme'
import { colorRoles, type ColorScheme } from './tokens'

// Strokes and fills are on the drawing's parts, so let them through as views that carry them.
vi.mock('react-native-svg', async () => {
  const { View } = await import('react-native')
  type Props = React.ComponentProps<typeof View>
  return {
    default: (props: Props) => <View {...props} />,
    Circle: (props: Props) => <View testID="ink" {...props} />,
    Path: (props: Props) => <View testID="ink" {...props} />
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
})

function setWindow(width: number) {
  Dimensions.set({ window: { ...originalWindow, width, height: 844 }, screen: { ...originalScreen, width, height: 844 } })
}

/** The roles that have `color` in `scheme`: two roles may share a value. */
const rolesWith = (scheme: ColorScheme, color: string) =>
  (Object.keys(colorRoles[scheme]) as (keyof typeof colorRoles.light)[])
    .filter(role => colorRoles[scheme][role].toLowerCase() === color.toLowerCase())

interface Drawn { what: string; foreground: string; background: string }

/** Every label and glyph in `root`, with the surface behind it. */
function drawn(root: TestInstance): Drawn[] {
  const found: Drawn[] = []
  for (const node of root.queryAll(item => typeof item.type === 'string')) {
    const isText = node.type === 'Text'
    const stroke = node.props.testID === 'ink' ? (node.props.stroke !== 'none' && node.props.stroke !== undefined ? node.props.stroke : node.props.fill) : undefined
    const foreground = isText ? styleOf(node).color : stroke
    if (!isText && node.props.testID !== 'ink') continue
    // A disabled row is dimmed on purpose, and the contrast rules do not ask for text that is off.
    if (disabledAbove(node)) continue
    const what = isText ? `“${String(node.children.join(''))}”` : 'a glyph'
    found.push({ what, foreground: String(foreground), background: styleOf(surfaceOf(node)).backgroundColor as string })
  }
  return found
}

function disabledAbove(node: TestInstance): boolean {
  for (let item: TestInstance | null = node; item; item = item.parent) {
    if (item.props.accessibilityState?.disabled === true) return true
  }
  return false
}

/** Fails, naming the pair, when something is drawn in a colour pair that design 0003 §4.3 does not list. */
function expectListed(scheme: ColorScheme, root: TestInstance, minimum = 1) {
  const items = drawn(root)
  expect(items.length).toBeGreaterThanOrEqual(minimum)
  const unlisted = items.filter(({ foreground, background }) => {
    const foregrounds = rolesWith(scheme, foreground)
    const backgrounds = rolesWith(scheme, background)
    return !foregrounds.some(fg => backgrounds.some(bg => isListed(scheme, fg, bg)))
  }).map(({ what, foreground, background }) => `${what}: ${foreground} on ${background}`)
  expect(unlisted).toEqual([])
}

const items: ActionItem[] = [
  { key: 'rename', label: 'Rename', icon: 'pencil', onSelect: () => {} },
  { key: 'archive', label: 'Archive', icon: 'archive', onSelect: () => {} },
  { key: 'delete', label: 'Delete…', icon: 'trash', destructive: true, onSelect: () => {} }
]

function Sheet() {
  return (
    <ThemeProvider>
      <ActionSheet visible title="Rust lifetimes question" caption="Last activity 1 d ago · 42 messages" reason="Archived sessions can’t be renamed." items={items} onClose={() => {}} />
    </ThemeProvider>
  )
}

function MenuOnItsTrigger() {
  const [open, setOpen] = useState(false)
  const trigger = createRef<ViewRef>()
  return (
    <ThemeProvider>
      <IconButton ref={trigger} icon="more" label="Options" expanded={open} onPress={() => setOpen(true)} />
      <Menu visible={open} label="Session options" anchor={trigger} items={items} onClose={() => setOpen(false)} />
    </ThemeProvider>
  )
}

function Confirmation() {
  return (
    <ThemeProvider>
      <Dialog
        visible destructive title="Delete this session?" text="It and its 42 messages will be deleted from Studio Mac."
        error="Studio Mac couldn’t delete it. Try again."
        actions={<><Button title="Cancel" onPress={() => {}} /><Button title="Delete" variant="danger" onPress={() => {}} /></>}
        onDismiss={() => {}}
      />
    </ThemeProvider>
  )
}

const schemes = ['light', 'dark'] as const

it.each(schemes)('draws the action sheet only in pairs the contrast table lists, at rest and with a row pressed, hovered and focused, in %s', async scheme => {
  asPlatform('web', scheme)
  setWindow(1000)
  await render(<Sheet />)
  const modal = screen.container
  expectListed(scheme, modal, 8)

  for (const name of ['Rename', 'Delete…']) {
    const row = screen.getByRole('button', { name })
    for (const event of ['hoverIn', 'focus'] as const) {
      await fireEvent(row, event)
      expect(styleOf(row).backgroundColor).toBe(name === 'Rename' ? colorRoles[scheme].surfacePressed : colorRoles[scheme].dangerSurface)
      expectListed(scheme, modal, 8)
      await fireEvent(row, event === 'hoverIn' ? 'hoverOut' : 'blur')
    }
    await fingerDown(row)
    expectListed(scheme, modal, 8)
  }
})

it.each(schemes)('draws the menu only in pairs the contrast table lists, with each row hovered or focused, in %s', async scheme => {
  asPlatform('web', scheme)
  setWindow(1000)
  await render(<MenuOnItsTrigger />)
  await fireEvent.press(screen.getByRole('button', { name: 'Options' }))
  // The trigger is on the page, which is not drawn here: the menu is what is checked.
  const menu = withRole('menu') as TestInstance
  expectListed(scheme, menu, 6)

  for (const name of ['Rename', 'Archive', 'Delete…']) {
    const row = screen.getByRole('menuitem', { name })
    await fireEvent(row, 'focus')
    expectListed(scheme, menu, 6)
    await fireEvent(row, 'blur')
  }
})

it.each(schemes)('draws the dialog, its error and its actions only in pairs the contrast table lists, in %s', async scheme => {
  asPlatform('ios', scheme)
  setWindow(390)
  await render(<Confirmation />)

  expectListed(scheme, screen.container, 5)
  // The error is in `dangerText` on `surfaceRaised`, which the table lists for this pair.
  expect(isListed(scheme, 'dangerText', 'surfaceRaised')).toBe(true)
})

it('does not treat a pair the table leaves out as listed', () => {
  // `textTertiary` on the red wash would be easy to reach for and is not in §4.3.
  expect(isListed('light', 'textTertiary', 'dangerSurface')).toBe(false)
  expect(isListed('light', 'textPrimary', 'surfaceRaised')).toBe(true)
})
