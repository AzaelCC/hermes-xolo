import { fireEvent, render, screen, userEvent, within } from '@testing-library/react-native'
import { AccessibilityInfo, Dimensions, Platform, useColorScheme } from 'react-native'
import type { TestInstance } from 'test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { Button, Dialog } from './index'
import {
  asPlatform, fakeTrigger, keyDown, modalOf, panelOf, scrimOf, styleOf, withRole
} from './overlay-test-support'
import { ThemeProvider } from './theme'
import { colorRoles } from './tokens'

// The glyphs' size is on the drawing, so keep the native SVG host out and read its props.
vi.mock('react-native-svg', async () => {
  const { View } = await import('react-native')
  return {
    default: (props: React.ComponentProps<typeof View>) => <View testID="glyph" {...props} />,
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

function setWindow(width: number, fontScale = 1) {
  Dimensions.set({
    window: { ...originalWindow, width, height: 844, fontScale },
    screen: { ...originalScreen, width, height: 844, fontScale }
  })
}

const title = 'Delete this session?'
const text = 'Rust lifetimes question and its 42 messages will be deleted from Studio Mac. This cannot be undone.'

function dialog(props: Partial<React.ComponentProps<typeof Dialog>> = {}) {
  return (
    <ThemeProvider>
      <Dialog
        visible title={title} text={text} destructive
        actions={<><Button title="Cancel" onPress={() => {}} /><Button title="Delete" variant="danger" onPress={() => {}} /></>}
        onDismiss={() => {}}
        {...props}
      />
    </ThemeProvider>
  )
}

/** The row the buttons sit in: the nearest view above them that lays its children out in a row. */
function actionsRow(): TestInstance {
  let node = screen.getByRole('button', { name: 'Cancel' }).parent
  while (node && styleOf(node).flexDirection !== 'row') node = node.parent
  if (!node) throw new Error('The buttons are not in a row.')
  return node
}

it.each(['light', 'dark'] as const)('draws a confirmation as a centred card with its title, text and actions, in %s', async scheme => {
  asPlatform('ios', scheme)
  setWindow(390)
  await render(dialog())
  const colors = colorRoles[scheme]
  const heading = screen.getByRole('header', { name: title })

  expect(heading).toHaveStyle({ color: colors.textPrimary, fontSize: 20, fontWeight: '600' })
  expect(screen.getByText(text)).toHaveStyle({ color: colors.textSecondary, fontSize: 16 })
  // A confirmation is a card in the middle of a phone, whatever its width.
  expect(panelOf(heading)).toHaveStyle({ backgroundColor: colors.surfaceRaised, borderRadius: 18, maxWidth: 440, width: '100%' })
  expect(panelOf(heading)).not.toHaveStyle({ borderTopLeftRadius: 18 })
  // The safe action first, at the bottom right.
  const actions = actionsRow()
  expect(styleOf(actions)).toMatchObject({ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap' })
  expect(within(actions).getAllByRole('button').map(button => button.props.accessibilityLabel)).toEqual(['Cancel', 'Delete'])
})

it('puts the card straight into the view that centres it, with no view of its own between them', async () => {
  // On an iPhone a plain wrapper there left the card as wide as the screen, with no padding or radius.
  asPlatform('ios')
  setWindow(390)
  await render(dialog())

  const card = panelOf(screen.getByRole('header', { name: title }))
  expect(styleOf(card.parent as TestInstance)).toMatchObject({ justifyContent: 'center', alignItems: 'center', padding: 24 })
})

it('is read out as an alert on a phone when it destroys something, and as a plain dialog otherwise', async () => {
  asPlatform('android')
  setWindow(390)
  const { rerender } = await render(dialog())

  expect(panelOf(screen.getByRole('header', { name: title }))).toHaveProp('accessibilityRole', 'alert')

  await rerender(dialog({ destructive: false }))
  expect(panelOf(screen.getByRole('header', { name: title }))).not.toHaveProp('accessibilityRole')
})

it('is an alertdialog on the web when it destroys something, named by its title and described by its text', async () => {
  asPlatform('web')
  setWindow(1000)
  await render(dialog())
  const heading = screen.getByRole('header', { name: title })

  const alertDialog = withRole('alertdialog')
  expect(alertDialog).toBeDefined()
  expect(withRole('dialog')).toBeUndefined()
  expect(alertDialog).toHaveProp('aria-modal', true)
  expect(alertDialog).toHaveProp('aria-labelledby', heading.props.nativeID)
  expect(alertDialog).toHaveProp('aria-describedby', screen.getByText(text).props.nativeID)
})

it('is a plain dialog on the web when it asks for no more than an answer, and has nothing to describe it without text', async () => {
  asPlatform('web')
  setWindow(1000)
  await render(dialog({ destructive: false, text: undefined }))

  const plain = withRole('dialog')
  expect(plain).toBeDefined()
  expect(withRole('alertdialog')).toBeUndefined()
  expect(plain).toHaveProp('aria-labelledby', screen.getByRole('header', { name: title }).props.nativeID)
  expect(plain).not.toHaveProp('aria-describedby')
})

it('shows what went wrong above the actions, as an alert, and stays open', async () => {
  asPlatform('android')
  setWindow(390)
  const onDismiss = vi.fn()
  const { rerender } = await render(dialog({ onDismiss }))
  expect(screen.queryByRole('alert', { name: /couldn’t/ })).toBeNull()

  const error = 'Studio Mac couldn’t delete it. Try again.'
  await rerender(dialog({ onDismiss, error }))

  const slot = screen.getByRole('alert', { name: error })
  expect(slot).toHaveStyle({ color: colorRoles.light.dangerText, fontSize: 14 })
  expect(slot).toHaveProp('accessibilityLiveRegion', 'polite')
  // A glyph says it is a problem without colour alone, and is not read out.
  const glyph = within(slot.parent as NonNullable<typeof slot.parent>).getByTestId('glyph', { includeHiddenElements: true })
  expect(glyph.props.width).toBe(16)
  expect(glyph).toHaveProp('aria-hidden', true)
  expect(screen.getByRole('header', { name: title })).toBeOnTheScreen()
  expect(onDismiss).not.toHaveBeenCalled()
})

it('has iOS queue the error for VoiceOver, once per message, and Android leave it to the live region', async () => {
  const announce = vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions)
  announce.mockClear()
  asPlatform('ios')
  setWindow(390)
  const { rerender } = await render(dialog())
  expect(announce).not.toHaveBeenCalled()

  await rerender(dialog({ error: 'Studio Mac couldn’t delete it.' }))
  await rerender(dialog({ error: 'Studio Mac couldn’t delete it.' }))
  expect(announce).toHaveBeenCalledOnce()
  expect(announce).toHaveBeenCalledWith('Studio Mac couldn’t delete it.', { queue: true })

  announce.mockClear()
  asPlatform('android')
  await rerender(dialog({ error: 'Studio Mac is offline.' }))
  expect(announce).not.toHaveBeenCalled()
})

it('puts what the caller gives it, such as a field, between the text and the actions', async () => {
  asPlatform('ios')
  setWindow(390)
  const { Text } = await import('react-native')
  await render(dialog({ children: <Text>Name field</Text> }))

  const heading = screen.getByRole('header', { name: title })
  const order = panelOf(heading).queryAll(node => typeof node.type === 'string' && node.type === 'Text')
    .map(node => node.children.length === 1 && typeof node.children[0] === 'string' ? node.children[0] : undefined)
  expect(order.indexOf(text)).toBeGreaterThan(order.indexOf(title))
  expect(order.indexOf('Name field')).toBeGreaterThan(order.indexOf(text))
  expect(order.indexOf('Cancel')).toBeGreaterThan(order.indexOf('Name field'))
})

it('is a bottom sheet on a phone when it asks to be, and a card on a tablet and on desktop', async () => {
  asPlatform('ios')
  setWindow(390)
  const { rerender } = await render(dialog({ destructive: false, phoneSheet: true }))
  expect(panelOf(screen.getByRole('header', { name: title }))).toHaveStyle({ borderTopLeftRadius: 18, borderTopRightRadius: 18, width: '100%' })
  expect(panelOf(screen.getByRole('header', { name: title }))).not.toHaveStyle({ maxWidth: 440 })

  setWindow(820)
  await rerender(dialog({ destructive: false, phoneSheet: true }))
  expect(panelOf(screen.getByRole('header', { name: title }))).toHaveStyle({ borderRadius: 18, maxWidth: 440 })

  asPlatform('web')
  setWindow(1000)
  await rerender(dialog({ destructive: false, phoneSheet: true }))
  expect(panelOf(screen.getByRole('header', { name: title }))).toHaveStyle({ borderRadius: 18, maxWidth: 440 })
})

it('is dismissed by the scrim, Android’s back button, Escape and a screen reader’s escape gesture', async () => {
  asPlatform('android')
  setWindow(390)
  const onDismiss = vi.fn()
  await render(dialog({ onDismiss }))
  const heading = screen.getByRole('header', { name: title })

  await fireEvent.press(scrimOf(heading))
  await fireEvent(modalOf(heading), 'requestClose')
  await keyDown(screen.getByRole('button', { name: 'Cancel' }), 'Escape')
  await fireEvent(panelOf(heading), 'accessibilityEscape')

  expect(onDismiss).toHaveBeenCalledTimes(4)
})

it('runs the action that was pressed, and leaves closing to the caller', async () => {
  asPlatform('ios')
  setWindow(390)
  const onDelete = vi.fn()
  const onDismiss = vi.fn()
  await render(dialog({ onDismiss, actions: <Button title="Delete" variant="danger" onPress={onDelete} /> }))

  await userEvent.setup().press(screen.getByRole('button', { name: 'Delete' }))

  expect(onDelete).toHaveBeenCalledOnce()
  expect(onDismiss).not.toHaveBeenCalled()
  expect(screen.getByRole('header', { name: title })).toBeOnTheScreen()
})

it('shows nothing while it is closed', async () => {
  asPlatform('ios')
  setWindow(390)
  await render(dialog({ visible: false }))

  expect(screen.queryByRole('header', { name: title })).toBeNull()
})

it('gives focus back to the control that opened it when it closes', async () => {
  asPlatform('web')
  setWindow(1000)
  const opener = fakeTrigger()
  const { rerender } = await render(dialog({ returnFocusTo: opener.ref }))
  expect(opener.node.focus).not.toHaveBeenCalled()

  await rerender(dialog({ returnFocusTo: opener.ref, visible: false }))

  expect(opener.node.focus).toHaveBeenCalledOnce()
})

it('lets its text and actions grow with the text size, and the actions wrap below it', async () => {
  asPlatform('android')
  setWindow(390, 2)
  await render(dialog())

  expect(screen.getByText(text)).not.toHaveProp('numberOfLines')
  expect(screen.getByRole('header', { name: title })).not.toHaveProp('numberOfLines')
  expect(styleOf(actionsRow()).flexWrap).toBe('wrap')
})

it('keeps its actions out of the scroller, so they stay in reach when the text fills the screen', async () => {
  asPlatform('android')
  setWindow(390, 2)
  await render(dialog())

  const scroller = screen.getByRole('header', { name: title }).parent as TestInstance
  let node: TestInstance | null = scroller
  while (node && String(node.type) !== 'RCTScrollView') node = node.parent
  expect(node).not.toBeNull()
  expect(within(node as TestInstance).queryByRole('button', { name: 'Cancel' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeOnTheScreen()
})
