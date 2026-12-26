import { fireEvent, render, screen, userEvent, within } from '@testing-library/react-native'
import { createRef, useState, type RefObject } from 'react'
import { AccessibilityInfo, Dimensions, Platform, useColorScheme } from 'react-native'
import type { TestInstance } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { IconButton, Menu, type ActionItem, type ViewRef } from './index'
import {
  asPlatform, fakeTrigger, fingerDown, focusCalls, keyDown, modalOf, scrimOf, styleOf, withRole
} from './overlay-test-support'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

// The glyphs' size is on the drawing, so keep the native SVG host out and read its props.
vi.mock('react-native-svg', async () => {
  const { View: Host } = await import('react-native')
  return {
    default: (props: React.ComponentProps<typeof Host>) => <Host testID="glyph" {...props} />,
    Circle: () => null,
    Path: () => null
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

function setWindow(width: number, height = 760) {
  Dimensions.set({ window: { ...originalWindow, width, height }, screen: { ...originalScreen, width, height } })
}

function makeItems(disabled: readonly string[] = []) {
  const onSelect = { rename: vi.fn(), archive: vi.fn(), delete: vi.fn() }
  const items: ActionItem[] = [
    { key: 'rename', label: 'Rename', icon: 'pencil', onSelect: onSelect.rename },
    { key: 'archive', label: 'Archive', icon: 'archive', onSelect: onSelect.archive },
    { key: 'delete', label: 'Delete…', icon: 'trash', destructive: true, onSelect: onSelect.delete }
  ].map(item => ({ ...item, disabled: disabled.includes(item.key) }) as ActionItem)
  return { items, onSelect }
}

interface HarnessProps {
  items: ActionItem[]
  reason?: string
  /** The ⋯ button's ref: the real one, so focus can be traced to it. */
  trigger?: RefObject<ViewRef | null>
  /** Anchor the menu somewhere else: where the trigger is not, or measures. */
  anchor?: RefObject<ViewRef | null>
}

/** A ⋯ button that opens the menu, as a sidebar row's will. */
function Harness({ items, reason, trigger = createRef<ViewRef>(), anchor }: HarnessProps) {
  const [open, setOpen] = useState(false)
  return (
    <ThemeProvider>
      <IconButton ref={trigger} icon="more" label="Options" expanded={open} onPress={() => setOpen(true)} />
      <Menu visible={open} label="Session options" anchor={anchor ?? trigger} items={items} reason={reason} onClose={() => setOpen(false)} />
    </ThemeProvider>
  )
}

const rows = () => ['Rename', 'Archive', 'Delete…'].map(name => screen.queryByRole('menuitem', { name }))
const row = (index: number) => rows()[index] as TestInstance
const tabStops = () => rows().map(item => item?.props.tabIndex)
const closed = () => rows().every(item => item === null)

async function openMenu() {
  const user = userEvent.setup()
  await user.press(screen.getByRole('button', { name: 'Options' }))
  return user
}

it('is reached from its trigger, which says it opens a menu and whether it is open', async () => {
  asPlatform('web')
  setWindow(1000)
  await render(<Harness items={makeItems().items} />)
  const trigger = screen.getByRole('button', { name: 'Options' })

  // `aria-haspopup` is for the web's tree: React Native's own views drop it, so it is checked in
  // Electron (see the PR), and what a test can see is the state a phone reads out.
  expect(trigger).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Options', expanded: false })).toBeOnTheScreen()
  expect(closed()).toBe(true)

  await userEvent.setup().press(trigger)

  expect(screen.getByRole('button', { name: 'Options', expanded: true })).toBeOnTheScreen()
  expect(withRole('menu')).toHaveProp('aria-label', 'Session options')
  expect(rows().every(Boolean)).toBe(true)
})

it('does not say that a plain icon button is expanded or collapsed', async () => {
  asPlatform('ios')
  await render(<ThemeProvider><IconButton icon="more" label="Options" onPress={() => {}} /></ThemeProvider>)

  expect(screen.getByRole('button', { name: 'Options' })).toHaveProp('accessibilityState', { disabled: false })
})

it('puts only the first item in Tab order, and moves that stop with the arrow keys, wrapping round', async () => {
  asPlatform('web')
  setWindow(1000)
  await render(<Harness items={makeItems().items} />)
  await openMenu()

  expect(tabStops()).toEqual([0, -1, -1])
  const prevented = await keyDown(row(0), 'ArrowDown')
  expect(prevented).toHaveBeenCalledOnce()
  expect(tabStops()).toEqual([-1, 0, -1])
  await keyDown(row(1), 'ArrowDown')
  expect(tabStops()).toEqual([-1, -1, 0])
  await keyDown(row(2), 'ArrowDown')
  expect(tabStops()).toEqual([0, -1, -1])
  await keyDown(row(0), 'ArrowUp')
  expect(tabStops()).toEqual([-1, -1, 0])
  await keyDown(row(2), 'Home')
  expect(tabStops()).toEqual([0, -1, -1])
  await keyDown(row(0), 'End')
  expect(tabStops()).toEqual([-1, -1, 0])
})

it('gives focus to the item the keys move to', async () => {
  asPlatform('web')
  setWindow(1000)
  const trigger = createRef<ViewRef>()
  await render(<Harness items={makeItems().items} trigger={trigger} />)
  await openMenu()
  const focus = focusCalls(trigger.current)
  focus.mockClear()

  await keyDown(row(0), 'ArrowDown')
  await keyDown(row(1), 'End')

  expect(focus).toHaveBeenCalledTimes(2)
  expect(focus.mock.contexts).not.toContain(trigger.current)
})

it('skips disabled items and never chooses one', async () => {
  asPlatform('web')
  setWindow(1000)
  const { items, onSelect } = makeItems(['rename', 'archive'])
  await render(<Harness items={items} reason="These need Studio Mac, which is offline." />)
  await openMenu()

  // The first enabled item has the keyboard, and the arrows wrap past the disabled ones.
  expect(tabStops()).toEqual([-1, -1, 0])
  await keyDown(row(2), 'ArrowDown')
  await keyDown(row(2), 'ArrowUp')
  await keyDown(row(2), 'Home')
  expect(tabStops()).toEqual([-1, -1, 0])
  const rename = screen.getByRole('menuitem', { name: 'Rename', disabled: true })
  expect(rename).toHaveProp('accessibilityHint', 'These need Studio Mac, which is offline.')
  expect(rename).toHaveStyle({ opacity: 0.45 })
  await userEvent.setup().press(rename)
  expect(onSelect.rename).not.toHaveBeenCalled()
  expect(closed()).toBe(false)
})

it('has no tab stop, and nothing for Space or the arrows to do, when every item is disabled', async () => {
  asPlatform('web')
  setWindow(1000)
  const { items, onSelect } = makeItems(['rename', 'archive', 'delete'])
  await render(<Harness items={items} />)
  await openMenu()

  expect(tabStops()).toEqual([-1, -1, -1])
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', ' ']) {
    expect(await keyDown(row(0), key)).not.toHaveBeenCalled()
  }
  expect(tabStops()).toEqual([-1, -1, -1])
  expect(onSelect.rename).not.toHaveBeenCalled()
})

it('chooses the item the keyboard is on with Space, closes, and gives the trigger focus back', async () => {
  asPlatform('web')
  setWindow(1000)
  const { items, onSelect } = makeItems()
  const trigger = createRef<ViewRef>()
  await render(<Harness items={items} trigger={trigger} />)
  await openMenu()
  await keyDown(row(0), 'ArrowDown')
  const focus = focusCalls(trigger.current)
  focus.mockClear()

  const prevented = await keyDown(row(1), ' ')

  expect(prevented).toHaveBeenCalledOnce()
  expect(onSelect.archive).toHaveBeenCalledOnce()
  expect(onSelect.rename).not.toHaveBeenCalled()
  expect(closed()).toBe(true)
  expect(focus).toHaveBeenCalledOnce()
  expect(focus.mock.contexts[0]).toBe(trigger.current)
})

it('chooses an item that is pressed or entered, and closes', async () => {
  asPlatform('web')
  setWindow(1000)
  const { items, onSelect } = makeItems()
  await render(<Harness items={items} />)
  const user = await openMenu()

  await user.press(screen.getByRole('menuitem', { name: 'Delete…' }))

  expect(onSelect.delete).toHaveBeenCalledOnce()
  expect(closed()).toBe(true)
})

it('closes on Escape and gives focus back to the trigger', async () => {
  asPlatform('web')
  setWindow(1000)
  const trigger = createRef<ViewRef>()
  await render(<Harness items={makeItems().items} trigger={trigger} />)
  await openMenu()
  const focus = focusCalls(trigger.current)
  focus.mockClear()

  await keyDown(row(1), 'Escape')

  expect(closed()).toBe(true)
  expect(focus).toHaveBeenCalledOnce()
  expect(focus.mock.contexts[0]).toBe(trigger.current)
  expect(screen.getByRole('button', { name: 'Options', expanded: false })).toBeOnTheScreen()
})

it.each([
  ['the scrim is pressed', async (): Promise<void> => { await fireEvent.press(scrimOf(row(0))) }],
  ['Android’s back button is pressed', async (): Promise<void> => { await fireEvent(modalOf(row(0)), 'requestClose') }]
] as const)('closes and gives focus back to the trigger when %s', async (_name, dismiss) => {
  asPlatform('web')
  setWindow(1000)
  const trigger = createRef<ViewRef>()
  await render(<Harness items={makeItems().items} trigger={trigger} />)
  await openMenu()
  const focus = focusCalls(trigger.current)
  focus.mockClear()

  await dismiss()

  expect(closed()).toBe(true)
  expect(focus).toHaveBeenCalledOnce()
  expect(focus.mock.contexts[0]).toBe(trigger.current)
})

it('moves the keyboard to an item the pointer comes to rest on, and to one that takes focus', async () => {
  asPlatform('web')
  setWindow(1000)
  await render(<Harness items={makeItems().items} />)
  await openMenu()

  await fireEvent(row(2), 'hoverIn')
  expect(tabStops()).toEqual([-1, -1, 0])
  await fireEvent(row(0), 'focus')
  expect(tabStops()).toEqual([0, -1, -1])
})

it.each(['light', 'dark'] as const)('draws the %s menu on surfaceRaised, with the destructive item set apart and in danger', async scheme => {
  asPlatform('web', scheme)
  setWindow(1000)
  await render(<Harness items={makeItems().items} />)
  await openMenu()
  const colors = colorRoles[scheme]
  const menu = withRole('menu') as TestInstance

  expect(menu).toHaveStyle({
    backgroundColor: colors.surfaceRaised, borderColor: colors.borderSubtle, borderRadius: 10, minWidth: 200, padding: 4
  })
  // Items are as tall as the desktop hit target, `small`, with a 16 dp glyph.
  expect(row(0)).toHaveStyle({ minHeight: 32, borderRadius: 6 })
  expect(screen.getByText('Rename')).toHaveStyle({ fontSize: 14, color: colors.textPrimary })
  expect(screen.getByText('Delete…')).toHaveStyle({ color: colors.dangerText })
  const glyphs = within(menu).getAllByTestId('glyph', { includeHiddenElements: true })
  expect(glyphs.map(glyph => glyph.props.width)).toEqual([16, 16, 16])
  // A hairline sits before the destructive item, and only there.
  const separators = menu.queryAll(node => styleOf(node).height === 1)
  expect(separators).toHaveLength(1)
  expect(styleOf(separators[0] as TestInstance).backgroundColor).toBe(colors.borderSubtle)

  await fireEvent(row(0), 'hoverIn')
  expect(row(0)).toHaveStyle({ backgroundColor: colors.surfacePressed })
  await fireEvent(row(2), 'focus')
  expect(row(2)).toHaveStyle({ backgroundColor: colors.dangerSurface })
  await fingerDown(row(2))
  expect(row(2)).toHaveStyle({ backgroundColor: colors.dangerSurface })
})

it('fills one row at a time when the keyboard moves on from the row the pointer rests on', async () => {
  asPlatform('web')
  setWindow(1000)
  await render(<Harness items={makeItems().items} />)
  await openMenu()
  const { surfacePressed } = colorRoles.light

  await fireEvent(row(0), 'hoverIn')
  await fireEvent(row(0), 'focus')
  expect(row(0)).toHaveStyle({ backgroundColor: surfacePressed })

  // ArrowDown: focus leaves the row the pointer is still over.
  await fireEvent(row(0), 'blur')
  await fireEvent(row(1), 'focus')
  expect(row(1)).toHaveStyle({ backgroundColor: surfacePressed })
  expect(styleOf(row(0)).backgroundColor).toBeUndefined()
})

it('draws no hairline when the destructive item comes first', async () => {
  asPlatform('web')
  setWindow(1000)
  const [rename, archive, remove] = makeItems().items as [ActionItem, ActionItem, ActionItem]
  await render(<Harness items={[remove, rename, archive]} />)
  await openMenu()

  expect((withRole('menu') as TestInstance).queryAll(node => styleOf(node).height === 1)).toHaveLength(0)
})

it('sits under its trigger and keeps to the window', async () => {
  asPlatform('web')
  setWindow(1000, 760)
  // Too close to the right edge to start at the trigger, too close to the bottom to go under it.
  const anchor = fakeTrigger({ x: 960, y: 700, width: 32, height: 32 })
  await render(<Harness items={makeItems().items} anchor={anchor.ref} />)
  await openMenu()
  const menu = withRole('menu') as TestInstance

  // Nothing is shown until the menu knows its own size.
  expect(menu).toHaveStyle({ opacity: 0 })
  await fireEvent(menu, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 120 } } })

  expect(menu).toHaveStyle({ opacity: 1, left: 792, top: 576 })
})

it('opens at the corner, rather than not at all, when it has no anchor', async () => {
  asPlatform('web')
  setWindow(1000)
  await render(<Harness items={makeItems().items} anchor={{ current: null }} />)
  await openMenu()
  const menu = withRole('menu') as TestInstance

  await fireEvent(menu, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 120 } } })

  expect(menu).toHaveStyle({ opacity: 1, left: 8, top: 4 })
})

it('is a plain list of buttons on a tablet, with no web semantics', async () => {
  asPlatform('ios')
  setWindow(820)
  await render(<Harness items={makeItems().items} />)
  await openMenu()

  expect(screen.queryByRole('menuitem')).toBeNull()
  const rename = screen.getByRole('button', { name: 'Rename' })
  expect(rename).not.toHaveProp('tabIndex')
  expect(withRole('menu')).toBeUndefined()
})

it('lets a phone’s screen reader land back on the trigger when it closes', async () => {
  asPlatform('android')
  setWindow(820)
  const send = vi.mocked(AccessibilityInfo.sendAccessibilityEvent)
  send.mockClear()
  const trigger = createRef<ViewRef>()
  await render(<Harness items={makeItems().items} trigger={trigger} />)
  await openMenu()

  await fireEvent(modalOf(screen.getByRole('button', { name: 'Rename' })), 'requestClose')

  expect(send).toHaveBeenCalledExactlyOnceWith(trigger.current, 'focus')
})
