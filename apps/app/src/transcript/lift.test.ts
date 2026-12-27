import { expect, it } from 'vitest'
import { liftedBox, liftTravel, measuredIn } from './lift'

const box = (top: number, bottom: number) => ({ x: 16, y: top, width: 284, height: bottom - top })
/** A sheet over a transcript 600 tall: nothing shows under it. */
const sheet = { height: 600, above: 400, below: 900 }

it.each([
  ['clear of the sheet stays', 100, 200, 0],
  ['under the sheet rises until it is clear', 350, 450, 50],
  ['at the very end of the transcript rises until it is clear', 540, 584, 184],
  ['over the top of the transcript cannot come down', -30, 100, 0],
  ['that fills the free space stays where the reader has it', -200, 700, 0],
  ['taller than the free space rises only until its top reaches the top', 100, 900, 100],
  ['that runs past the end rises no further than leaves the end under the sheet', 500, 900, 200]
])('a message %s', (_, top, bottom, travel) => {
  expect(liftTravel(box(top, bottom), sheet)).toBe(travel)
})

// A dialog over 250 to 350.
const dialog = { height: 600, above: 250, below: 350 }

it('leaves a message that is already clear under a dialog, and raises one the dialog covers', () => {
  expect(liftTravel(box(500, 560), dialog)).toBe(0)
  expect(liftTravel(box(320, 420), dialog)).toBe(170)
})

it('lights the part that shows between the top of the transcript and the panel', () => {
  expect(liftedBox(box(-20, 500), sheet, 0)).toEqual({ x: 16, y: 0, width: 284, height: 400 })
  expect(liftedBox(box(350, 450), sheet, 50)).toEqual({ x: 16, y: 300, width: 284, height: 100 })
  expect(liftedBox(box(500, 700), dialog, 0)).toEqual({ x: 16, y: 500, width: 284, height: 100 })
})

it('lights nothing where the panel leaves no room worth it', () => {
  expect(liftedBox(box(100, 160), { height: 600, above: 110, below: 900 }, 0)).toBeNull()
})

it('does not take a box from a document that has not resized with its view', () => {
  const said = { ...box(0, 10), view: 600 }
  expect(measuredIn(said, 601.5)).toBe(true)
  expect(measuredIn(said, 900)).toBe(false)
})
