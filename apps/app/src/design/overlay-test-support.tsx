import { fireEvent, screen } from '@testing-library/react-native'
import type { RefObject } from 'react'
import { Platform, StyleSheet, useColorScheme, type ViewStyle } from 'react-native'
import type { TestInstance } from 'test-renderer'
import { vi } from 'vitest'
import { contrast } from './contrast'
import { contrastRules, type Role } from './contrast-rules'
import type { ViewRef } from './focus'
import { colorRoles, type ColorScheme } from './tokens'

export function asPlatform(os: 'ios' | 'android' | 'web', scheme: ColorScheme = 'light'): void {
  Object.assign(Platform, { OS: os })
  vi.mocked(useColorScheme).mockReturnValue(scheme)
}

/** The style a host element was given, flattened. */
export function styleOf(element: TestInstance): ViewStyle & { color?: string } {
  return StyleSheet.flatten(element.props.style) ?? {}
}

/** The nearest ancestor (or the element itself) that draws a background. */
export function surfaceOf(element: TestInstance): TestInstance {
  let node: TestInstance | null = element
  while (node && styleOf(node).backgroundColor === undefined) node = node.parent
  if (!node) throw new Error('Nothing behind this element draws a background.')
  return node
}

/** What a sheet or a dialog stands on. */
export function panelOf(element: TestInstance): TestInstance {
  let node: TestInstance | null = element
  while (node && (node.props.style === undefined || styleOf(node).borderRadius === undefined &&
    styleOf(node).borderTopLeftRadius === undefined)) node = node.parent
  if (!node) throw new Error('This element is not inside a panel.')
  return node
}

/** A finger down on a `Pressable`, and lifted. */
const touch = { identifier: 0, locationX: 1, locationY: 1, pageX: 1, pageY: 1, target: 1, timestamp: 1, force: 0 }
const touchEvent = {
  nativeEvent: { ...touch, touches: [touch], changedTouches: [touch] }, persist() {}, currentTarget: 1,
  touchHistory: { touchBank: [], numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: 1 }
}
export const fingerDown = (element: TestInstance) => fireEvent(element, 'responderGrant', touchEvent)
export const fingerUp = (element: TestInstance) => fireEvent(element, 'responderRelease', touchEvent)

export const keyDown = (element: TestInstance, key: string) => {
  const preventDefault = vi.fn()
  return fireEvent(element, 'keyDown', { nativeEvent: { key }, preventDefault }).then(() => preventDefault)
}

/** The modal around an element: where Android's back button lands. */
export function modalOf(element: TestInstance): TestInstance {
  let node: TestInstance | null = element
  while (node && String(node.type) !== 'Modal') node = node.parent
  if (!node) throw new Error('This element is not inside a modal.')
  return node
}

/** The dimmed backdrop, which a finger can press but a screen reader and Tab skip. */
export function scrimOf(element: TestInstance): TestInstance {
  const [scrim] = modalOf(element).queryAll(node => node.props.tabIndex === -1 && node.props.accessible === false)
  if (!scrim) throw new Error('This modal has no scrim.')
  return scrim
}

/**
 * The view given `role`. A plain view is not an accessibility element, so `getByRole` skips it.
 * React Native turns the roles it knows (`menu`) into `accessibilityRole` and keeps the rest.
 */
export function withRole(role: string): TestInstance | undefined {
  return screen.container.queryAll(node =>
    typeof node.type === 'string' && (node.props.role === role || node.props.accessibilityRole === role))[0]
}

/**
 * React Native's test host answers `focus` on its prototype, one mock for every view: the calls
 * say which view was given focus, in order.
 */
export function focusCalls(anyView: ViewRef | null) {
  return vi.mocked((Object.getPrototypeOf(anyView) as { focus(): void }).focus)
}

/** A control that is not on screen but answers `focus` and `measureInWindow`, as a trigger would. */
export function fakeTrigger(rect = { x: 900, y: 8, width: 32, height: 32 }) {
  const node = {
    focus: vi.fn(),
    measureInWindow: vi.fn((callback: (x: number, y: number, width: number, height: number) => void) => {
      callback(rect.x, rect.y, rect.width, rect.height)
    })
  }
  return { node, ref: { current: node } as unknown as RefObject<ViewRef | null> }
}

/**
 * Whether design 0003 §4.3 lists `foreground` on `background` and the pair passes its minimum in
 * `scheme`. A pair the table does not list is not allowed.
 */
export function isListed(scheme: ColorScheme, foreground: Role, background: Role): boolean {
  const colors = colorRoles[scheme]
  return contrastRules.some(rule => rule.foreground === foreground && rule.backgrounds.includes(background) &&
    contrast(colors[foreground], colors[background]) >= rule.minimum)
}
