import { expect, it } from 'vitest'
import { placeMenu } from './place-menu'

const window = { width: 1000, height: 760 }
const menu = { width: 200, height: 120 }
const gap = 4
const margin = 8

it('starts at the trigger’s edge, a gap below it', () => {
  expect(placeMenu({ x: 300, y: 40, width: 32, height: 32 }, menu, window, gap, margin)).toEqual({ left: 300, top: 76 })
})

it('slides left when the menu would run off the right edge', () => {
  expect(placeMenu({ x: 960, y: 40, width: 32, height: 32 }, menu, window, gap, margin).left).toBe(792)
})

it('keeps a margin from the left edge', () => {
  expect(placeMenu({ x: 2, y: 40, width: 32, height: 32 }, menu, window, gap, margin).left).toBe(8)
})

it('goes above the trigger when it would run off the bottom', () => {
  expect(placeMenu({ x: 300, y: 700, width: 32, height: 32 }, menu, window, gap, margin).top).toBe(576)
})

it('goes under the trigger when it just fits, and not when it just does not', () => {
  // 760 − margin = 752: a menu 120 tall may start at 632.
  expect(placeMenu({ x: 0, y: 596, width: 32, height: 32 }, menu, window, gap, margin).top).toBe(632)
  expect(placeMenu({ x: 0, y: 597, width: 32, height: 32 }, menu, window, gap, margin).top).toBe(473)
})

it('stays inside the window when it fits neither above nor below', () => {
  expect(placeMenu({ x: 0, y: 40, width: 32, height: 32 }, { width: 200, height: 900 }, window, gap, margin).top).toBe(8)
})
