import { expect, it } from 'vitest'
import { liftedRect, placeLift } from './lift'

const box = (top: number, bottom: number) => ({ left: 16, top, right: 300, bottom })

it.each([
  ['stays where it is when it is clear of the sheet', 100, 200, 0],
  ['moves up only until it is clear of the sheet', 350, 450, -50],
  ['comes down into view from over the top', -30, 100, 30],
  ['that fills the free space stays where the reader has it', -200, 700, 0],
  ['taller than the free space moves up only until its top reaches the top', 100, 900, -100],
  ['taller than the free space comes down until it fills it', -700, 150, 250]
])('a message that %s', (_, top, bottom, shift) => {
  // A sheet: nothing shows under it.
  expect(placeLift(box(top, bottom), { id: 'u:1', above: 400, below: 900 }, 600).shift).toBe(shift)
})

// A dialog over 250 to 350 of a transcript 600 tall.
it.each([
  ['that is already clear under the dialog stays there', 500, 560, 0, 350],
  ['that is nearer the space under the dialog goes down to it', 320, 420, 30, 350],
  ['that is nearer the space over it goes up', 200, 300, -50, 0],
  ['that the space under it cannot hold goes up', 300, 580, -300, 0]
])('a message %s', (_, top, bottom, shift, space) => {
  const placed = placeLift(box(top, bottom), { id: 'u:1', above: 250, below: 350 }, 600)
  expect([placed.shift, placed.space.top]).toEqual([shift, space])
})

it('shows the part between the top of the transcript and the sheet', () => {
  expect(liftedRect(box(-20, 500), { top: 0, bottom: 400 })).toEqual({ x: 16, y: 0, width: 284, height: 400 })
  expect(liftedRect(box(100, 160), { top: 0, bottom: 400 })).toEqual({ x: 16, y: 100, width: 284, height: 60 })
})

it('shows nothing where the sheet leaves no room worth lighting', () => {
  expect(liftedRect(box(100, 160), { top: 0, bottom: 110 })).toBeNull()
})
