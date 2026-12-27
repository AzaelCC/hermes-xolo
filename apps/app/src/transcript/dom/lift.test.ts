import { expect, it } from 'vitest'
import { liftedRect, liftShift } from './lift'

const box = (top: number, bottom: number) => ({ left: 16, top, right: 300, bottom })

it.each([
  ['stays where it is when it is clear of the sheet', 100, 200, 0],
  ['moves up only until it is clear of the sheet', 350, 450, -50],
  ['comes down into view from over the top', -30, 100, 30],
  ['that fills the free space stays where the reader has it', -200, 700, 0],
  ['taller than the free space moves up only until its top reaches the top', 100, 900, -100],
  ['taller than the free space comes down until it fills it', -700, 150, 250]
])('a message that %s', (_, top, bottom, shift) => {
  expect(liftShift(box(top, bottom), 400)).toBe(shift)
})

it('shows the part between the top of the transcript and the sheet', () => {
  expect(liftedRect(box(-20, 500), 400)).toEqual({ x: 16, y: 0, width: 284, height: 400 })
  expect(liftedRect(box(100, 160), 400)).toEqual({ x: 16, y: 100, width: 284, height: 60 })
})

it('shows nothing where the sheet leaves no room worth lighting', () => {
  expect(liftedRect(box(100, 160), 110)).toBeNull()
})
