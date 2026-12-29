import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native'
import { AccessibilityInfo, Animated, Dimensions, Platform, useColorScheme, View } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { ActionSheet, type ActionItem } from './index'
import {
  asPlatform, fakeTrigger, fingerDown, fingerUp, keyDown, modalOf, panelOf, scrimOf, styleOf, withRole
} from './overlay-test-support'
import type { ViewRef } from './focus'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

// The glyphs' size is on the drawing, so keep the native SVG host out and read its props.
vi.mock('react-native-svg', async () => {
  const svg = await import('react-native')
  return {
    default: (props: React.ComponentProps<typeof svg.View>) => <svg.View testID="glyph" {...props} />,
    Circle: () => null,
    Path: svg.View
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
  vi.useRealTimers()
})

function setWindow(width: number, fontScale = 1) {
  Dimensions.set({
    window: { ...originalWindow, width, height: 844, fontScale },
    screen: { ...originalScreen, width, height: 844, fontScale }
  })
}

const title = 'Rust lifetimes question'
const caption = 'Last activity 1 d ago · 42 messages'

function makeItems(overrides: Partial<ActionItem> = {}) {
  const onSelect = { rename: vi.fn(), archive: vi.fn(), delete: vi.fn() }
  const items: ActionItem[] = [
    { key: 'rename', label: 'Rename', icon: 'pencil', onSelect: onSelect.rename },
    { key: 'archive', label: 'Archive', icon: 'archive', onSelect: onSelect.archive },
    { key: 'delete', label: 'Delete…', icon: 'trash', destructive: true, onSelect: onSelect.delete }
  ].map(item => ({ ...item, ...overrides }) as ActionItem)
  return { items, onSelect }
}

function sheet(props: Partial<React.ComponentProps<typeof ActionSheet>> = {}) {
  const { items } = makeItems()
  return (
    <ThemeProvider>
      <ActionSheet visible title={title} caption={caption} items={items} onClose={() => {}} {...props} />
    </ThemeProvider>
  )
}

it.each([['ios', 44], ['android', 48]] as const)('opens a %s phone’s sheet with its header and items', async (platform, hitTarget) => {
  asPlatform(platform)
  setWindow(390)
  await render(sheet())
  const colors = colorRoles.light

  const heading = screen.getByRole('header', { name: title })
  expect(heading).toHaveStyle({ color: colors.textPrimary, fontSize: 16, fontWeight: '600' })
  expect(heading).toHaveProp('numberOfLines', 1)
  expect(screen.getByText(caption)).toHaveStyle({ color: colors.textTertiary, fontSize: 12 })
  // A bottom sheet on `surfaceRaised`, round at the top only; no web dialog semantics on a phone.
  expect(panelOf(heading)).toHaveStyle({
    backgroundColor: colors.surfaceRaised, borderTopLeftRadius: 18, borderTopRightRadius: 18, width: '100%'
  })
  expect(withRole('dialog')).toBeUndefined()

  for (const name of ['Rename', 'Archive', 'Delete…']) {
    const row = screen.getByRole('button', { name, disabled: false })
    expect(row).toHaveStyle({ minHeight: hitTarget, borderRadius: 10 })
    expect(row).not.toHaveStyle({ height: hitTarget })
  }
  // Three 20 dp glyphs, one per item, and nothing else is drawn in the sheet.
  const glyphs = screen.getAllByTestId('glyph', { includeHiddenElements: true })
  expect(glyphs.map(glyph => glyph.props.width)).toEqual([20, 20, 20])
  expect(glyphs.every(glyph => glyph.props.height === 20)).toBe(true)
})

it.each([['a sheet', 390], ['a dialog', 800]])('leaves a hole in the scrim of %s where it is told to', async (_, width) => {
  asPlatform('ios')
  setWindow(width)
  const onClose = vi.fn()
  const onPanelPlaced = vi.fn()
  vi.spyOn(View.prototype as unknown as ViewRef, 'measureInWindow').mockImplementation(callback => {
    callback(0, 20, width, 824)
  })
  const spotlight = { x: 16, y: 120, width: 200, height: 60, radius: 18 }
  await render(sheet({ spotlight, onPanelPlaced, onClose }))
  const heading = screen.getByRole('header', { name: title })
  const layout = (y: number) => ({ nativeEvent: { layout: { x: 0, y, width, height: 300 } }, persist() {} })

  // The layer and its panel are measured as they are laid out.
  const root = modalOf(heading)
  for (const view of root.queryAll(node => typeof node.props.onLayout === 'function')) {
    await fireEvent(view, 'layout', layout(524))
  }

  // In the window's coordinates, as the spotlight is.
  expect(onPanelPlaced).toHaveBeenLastCalledWith(544, 844)
  expect(screen.getByTestId('spotlight', { includeHiddenElements: true })).toHaveStyle({
    left: 16, top: 100, width: 200, height: 60, borderRadius: 18
  })
  // The scrim is what surrounds it, out past every edge.
  const around = screen.getByTestId('spotlight', { includeHiddenElements: true })
  expect(around).toHaveStyle({ outlineColor: colorRoles.light.scrim })
  expect(styleOf(around).outlineWidth).toBeGreaterThanOrEqual(824)
  // A press anywhere off the panel, the lit part with it, is still the way out.
  await fireEvent.press(scrimOf(heading))
  expect(onClose).toHaveBeenCalledOnce()
})

it('takes a panel as placed once its layer covers the window, or has had time to', async () => {
  asPlatform('android')
  setWindow(390)
  vi.useFakeTimers()
  let layerHeight = 796
  vi.spyOn(View.prototype as unknown as ViewRef, 'measureInWindow').mockImplementation(callback => {
    callback(0, 0, 390, layerHeight)
  })
  const onPanelPlaced = vi.fn()
  await render(sheet({ onPanelPlaced }))
  const root = modalOf(screen.getByRole('header', { name: title }))
  const layOut = async (y: number) => {
    const event = { nativeEvent: { layout: { x: 0, y, width: 390, height: 120 } }, persist() {} }
    for (const view of root.queryAll(node => typeof node.props.onLayout === 'function')) {
      await fireEvent(view, 'layout', event)
    }
  }

  // A layout short of the window by the navigation bar, as Android's first one is.
  await layOut(676)
  expect(onPanelPlaced).not.toHaveBeenCalled()
  layerHeight = 844
  await layOut(724)
  expect(onPanelPlaced).toHaveBeenCalledExactlyOnceWith(724, 844)

  layerHeight = 700
  await layOut(580)
  await act(async () => { await vi.advanceTimersByTimeAsync(300) })
  expect(onPanelPlaced).toHaveBeenLastCalledWith(580, 700)
})

it('keeps a sheet with something moving with it off the screen until it sets off', async () => {
  asPlatform('android')
  setWindow(390)
  vi.useFakeTimers()
  const runs = recordTiming()
  let layerHeight = 796
  vi.spyOn(View.prototype as unknown as ViewRef, 'measureInWindow').mockImplementation(callback => {
    callback(0, 0, 390, layerHeight)
  })
  const progress = new Animated.Value(0)
  const spotlight = { x: 0, y: 0, width: 10, height: 10, radius: 4 }
  await render(sheet({ progress, spotlight }))
  const heading = () => screen.getByRole('header', { name: title })
  /** How far below the layer's top the panel's top is drawn, with the panel laid out at `y`. */
  const layOut = async (y: number) => {
    const event = { nativeEvent: { layout: { x: 0, y, width: 390, height: 120 } }, persist() {} }
    for (const view of modalOf(heading()).queryAll(node => typeof node.props.onLayout === 'function')) {
      await fireEvent(view, 'layout', event)
    }
    const transform = styleOf(panelOf(heading())).transform as { translateY: number }[]
    return y + transform[0]!.translateY
  }

  // Android's first layout stops short of the window: nothing may show there.
  expect(await layOut(676)).toBeGreaterThanOrEqual(844)
  expect(runs).toEqual([])
  // Then the whole window: it slides by its own height, from just under it.
  layerHeight = 844
  expect(await layOut(724)).toBe(844)
  expect(runs.map(run => run.to)).toEqual([1])
})

/** The sheet's way, recorded and finished by the test. */
function recordTiming() {
  const runs: { to: unknown; duration: unknown; finish(): void }[] = []
  vi.spyOn(Animated, 'timing').mockImplementation((_value, config) => ({
    start: (done?: (result: { finished: boolean }) => void) => {
      runs.push({ to: config.toValue, duration: config.duration, finish: () => done?.({ finished: true }) })
    },
    stop: () => {},
    reset: () => {}
  }) as Animated.CompositeAnimation)
  return runs
}

/** A layer over the whole window, measured, and its panel laid out on the window's bottom edge. */
function coverWindow() {
  vi.spyOn(View.prototype as unknown as ViewRef, 'measureInWindow').mockImplementation(callback => {
    callback(0, 0, 390, 844)
  })
  return async () => {
    const event = { nativeEvent: { layout: { x: 0, y: 724, width: 390, height: 120 } }, persist() {} }
    const root = modalOf(screen.getByRole('header', { name: title }))
    for (const view of root.queryAll(node => typeof node.props.onLayout === 'function')) {
      await fireEvent(view, 'layout', event)
    }
  }
}

it('waits for the spotlight, so that nothing is dimmed before it is lit', async () => {
  asPlatform('ios')
  setWindow(390)
  vi.useFakeTimers()
  const runs = recordTiming()
  const progress = new Animated.Value(0)
  const layOut = coverWindow()
  const view = await render(sheet({ spotlight: null, progress }))
  await layOut()
  expect(runs).toEqual([])
  await view.rerender(sheet({ spotlight: { x: 0, y: 0, width: 10, height: 10, radius: 4 }, progress }))
  expect(runs.map(run => run.to)).toEqual([1])
})

it('opens without a spotlight that never comes', async () => {
  asPlatform('ios')
  setWindow(390)
  vi.useFakeTimers()
  const runs = recordTiming()
  await render(sheet({ spotlight: null }))
  await act(async () => { await vi.advanceTimersByTimeAsync(499) })
  expect(runs).toEqual([])
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(runs.map(run => run.to)).toEqual([1])
})

it('leaves the way it came when its owner moves with it, taking no more presses', async () => {
  asPlatform('ios')
  setWindow(390)
  const runs = recordTiming()
  const progress = new Animated.Value(0)
  const onClosed = vi.fn()
  const layOut = coverWindow()
  const view = await render(sheet({ progress, onClosed }))
  await layOut()
  await view.rerender(sheet({ progress, onClosed, visible: false }))

  expect(runs.map(run => run.to)).toEqual([1, 0])
  const row = screen.getByRole('button', { name: 'Rename' })
  expect(modalOf(row).queryAll(node => node.props.pointerEvents === 'none')).not.toHaveLength(0)
  expect(onClosed).not.toHaveBeenCalled()

  await act(async () => { runs[1]!.finish() })
  expect(onClosed).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull()
})

it('draws a quiet title small, with no line under its header', async () => {
  asPlatform('ios')
  setWindow(390)
  await render(sheet({ quietTitle: true }))

  const heading = screen.getByRole('header', { name: title })
  expect(heading).toHaveStyle({ color: colorRoles.light.textTertiary, fontSize: 12 })
  expect(heading.parent).toHaveStyle({ borderBottomWidth: 0 })
})

it('keeps the whole title for a screen reader when it is cut to one line', async () => {
  asPlatform('ios')
  setWindow(390)
  const long = 'Can you check why the backup job on the NAS stops at 3 a.m. and never writes the report?'
  await render(sheet({ title: long }))

  expect(screen.getByRole('header', { name: long })).toHaveProp('numberOfLines', 1)
})

it('leaves out a caption and a reason it is not given', async () => {
  asPlatform('ios')
  setWindow(390)
  await render(sheet({ caption: undefined }))

  expect(screen.queryByText(caption)).toBeNull()
  expect(screen.getByRole('header', { name: title })).toBeOnTheScreen()
})

it('says why items are disabled in the header and as each one’s hint, and does nothing when one is pressed', async () => {
  asPlatform('ios')
  setWindow(390)
  const reason = 'These need Studio Mac, which is offline.'
  const { items, onSelect } = makeItems({ disabled: true })
  const onClose = vi.fn()
  await render(sheet({ items, reason, onClose }))
  const colors = colorRoles.light

  expect(screen.getByText(reason)).toHaveStyle({ color: colors.textTertiary, fontSize: 14 })
  const user = userEvent.setup()
  for (const name of ['Rename', 'Archive', 'Delete…']) {
    const row = screen.getByRole('button', { name, disabled: true })
    expect(row).toHaveProp('accessibilityHint', reason)
    expect(row).toHaveStyle({ opacity: 0.45 })
    await user.press(row)
  }
  expect(onSelect.rename).not.toHaveBeenCalled()
  expect(onSelect.archive).not.toHaveBeenCalled()
  expect(onSelect.delete).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

it('closes the sheet and then runs the item that was chosen', async () => {
  asPlatform('android')
  setWindow(390)
  const { items, onSelect } = makeItems()
  const onClose = vi.fn()
  await render(sheet({ items, onClose }))

  await userEvent.setup().press(screen.getByRole('button', { name: 'Archive' }))

  expect(onClose).toHaveBeenCalledOnce()
  expect(onSelect.archive).toHaveBeenCalledOnce()
  expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(onSelect.archive.mock.invocationCallOrder[0] ?? 0)
  expect(onSelect.rename).not.toHaveBeenCalled()
})

it.each(['light', 'dark'] as const)('fills a row with surfacePressed, and a destructive one with dangerSurface, when %s', async scheme => {
  vi.useFakeTimers()
  asPlatform('web', scheme)
  setWindow(1000)
  await render(sheet())
  const colors = colorRoles[scheme]
  const rename = screen.getByRole('button', { name: 'Rename' })
  const remove = screen.getByRole('button', { name: 'Delete…' })

  expect(styleOf(rename).backgroundColor).toBeUndefined()
  expect(styleOf(remove).backgroundColor).toBeUndefined()
  expect(within(remove).getByText('Delete…')).toHaveStyle({ color: colors.dangerText })
  expect(within(rename).getByText('Rename')).toHaveStyle({ color: colors.textPrimary })

  // Pressed, hovered and focused: each fills on its own, and lets go.
  await fingerDown(rename)
  expect(rename).toHaveStyle({ backgroundColor: colors.surfacePressed })
  await fingerUp(rename)
  // A press is shown for at least 130 ms, however brief.
  await act(() => vi.advanceTimersByTimeAsync(200))
  expect(styleOf(rename).backgroundColor).toBeUndefined()
  await fingerDown(remove)
  expect(remove).toHaveStyle({ backgroundColor: colors.dangerSurface })
  await fingerUp(remove)
  await act(() => vi.advanceTimersByTimeAsync(200))
  expect(styleOf(remove).backgroundColor).toBeUndefined()
  for (const [event, leave] of [['hoverIn', 'hoverOut'], ['focus', 'blur']] as const) {
    await fireEvent(rename, event)
    expect(rename).toHaveStyle({ backgroundColor: colors.surfacePressed })
    await fireEvent(rename, leave)
    expect(styleOf(rename).backgroundColor).toBeUndefined()
    await fireEvent(remove, event)
    expect(remove).toHaveStyle({ backgroundColor: colors.dangerSurface })
    await fireEvent(remove, leave)
    expect(styleOf(remove).backgroundColor).toBeUndefined()
  }
})

it('leaves a disabled row unfilled when it is hovered or focused', async () => {
  asPlatform('web')
  setWindow(1000)
  const { items } = makeItems({ disabled: true })
  await render(sheet({ items }))
  const row = screen.getByRole('button', { name: 'Delete…', disabled: true })

  await fireEvent(row, 'hoverIn')
  await fireEvent(row, 'focus')
  expect(styleOf(row).backgroundColor).toBeUndefined()
})

it('is dismissed by the scrim, Android’s back button, Escape and a screen reader’s escape gesture', async () => {
  asPlatform('ios')
  setWindow(390)
  const onClose = vi.fn()
  await render(sheet({ onClose }))
  const heading = screen.getByRole('header', { name: title })

  await fireEvent(modalOf(heading), 'requestClose')
  await keyDown(screen.getByRole('button', { name: 'Rename' }), 'Escape')
  await fireEvent(panelOf(heading), 'accessibilityEscape')
  expect(onClose).toHaveBeenCalledTimes(3)

  await keyDown(screen.getByRole('button', { name: 'Rename' }), 'ArrowDown')
  expect(onClose).toHaveBeenCalledTimes(3)
})

it('closes when the scrim is pressed, which a screen reader and Tab skip', async () => {
  asPlatform('ios')
  setWindow(390)
  const onClose = vi.fn()
  await render(sheet({ onClose }))

  const scrim = scrimOf(screen.getByRole('header', { name: title }))
  expect(scrim).toHaveStyle({ backgroundColor: undefined })
  await fireEvent.press(scrim)

  expect(onClose).toHaveBeenCalledOnce()
})

it('shows as a dialog with web semantics on desktop, named by its title', async () => {
  asPlatform('web')
  setWindow(1000)
  await render(sheet())
  const heading = screen.getByRole('header', { name: title })

  const dialog = withRole('dialog')
  expect(dialog).toBeDefined()
  expect(dialog).toHaveProp('aria-modal', true)
  expect(dialog).toHaveProp('aria-labelledby', heading.props.nativeID)
  // A card in the middle, not a sheet from the bottom.
  expect(panelOf(heading)).toHaveStyle({ borderRadius: 18, maxWidth: 440 })
  expect(panelOf(heading)).not.toHaveStyle({ borderTopLeftRadius: 18 })
})

it('shows as a dialog on a tablet, with no web semantics', async () => {
  asPlatform('ios')
  setWindow(820)
  await render(sheet())

  expect(withRole('dialog')).toBeUndefined()
  expect(panelOf(screen.getByRole('header', { name: title }))).toHaveStyle({ borderRadius: 18, maxWidth: 440 })
})

it('shows nothing while it is closed', async () => {
  asPlatform('ios')
  setWindow(390)
  await render(sheet({ visible: false }))

  expect(screen.queryByRole('header', { name: title })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull()
})

it.each([
  ['a phone', 'ios'],
  ['desktop', 'web']
] as const)('lets a screen reader land back on the opener of %s’s sheet when it closes', async (_name, platform) => {
  asPlatform(platform)
  setWindow(platform === 'web' ? 1000 : 390)
  const send = vi.mocked(AccessibilityInfo.sendAccessibilityEvent)
  send.mockClear()
  const opener = fakeTrigger()
  const page = (visible: boolean) => sheet({ visible, returnFocusTo: opener.ref })
  const { rerender } = await render(page(true))
  expect(opener.node.focus).not.toHaveBeenCalled()

  await rerender(page(false))

  expect(opener.node.focus).toHaveBeenCalledOnce()
  // A phone's screen reader moves only when told; the web's focus is the screen reader's.
  expect(send).toHaveBeenCalledTimes(platform === 'web' ? 0 : 1)
  if (platform !== 'web') expect(send).toHaveBeenCalledWith(opener.node, 'focus')
})

it('keeps its rows as tall as their text at the largest text size', async () => {
  asPlatform('android')
  setWindow(390, 2)
  await render(sheet({ reason: 'These need Studio Mac, which is offline.' }))

  for (const name of ['Rename', 'Archive', 'Delete…']) {
    const row = screen.getByRole('button', { name })
    expect(row).toHaveStyle({ minHeight: 48 })
    expect(row).not.toHaveStyle({ height: 48 })
  }
  // The title gets three lines rather than one, so the session can still be told; the caption and
  // the reason wrap.
  expect(screen.getByRole('header', { name: title })).toHaveProp('numberOfLines', 3)
  expect(screen.getByText(caption)).not.toHaveProp('numberOfLines')
  expect(screen.getByText('These need Studio Mac, which is offline.')).not.toHaveProp('numberOfLines')
})

it('gives its glyphs no name, so a row is read out by its label alone', async () => {
  asPlatform('ios')
  setWindow(390)
  await render(sheet())

  const row = screen.getByRole('button', { name: 'Rename' })
  const [glyph] = within(row).getAllByTestId('glyph', { includeHiddenElements: true })
  expect(glyph).toHaveProp('accessible', false)
  expect(glyph).toHaveProp('aria-hidden', true)
  expect(glyph).toHaveProp('importantForAccessibility', 'no-hide-descendants')
})
