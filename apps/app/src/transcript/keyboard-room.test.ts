import { describe, expect, it } from 'vitest'
import { checkedRoom, placeAboveKeyboard, STILL, type KeyboardRoom } from './keyboard-room'

const closed = { height: 0, moving: false }
const none = { top: 0, bottom: 0 }
const atEnd: KeyboardRoom = { slack: 0, following: true, covered: 0 }
const opening = { height: 300, moving: true }
const open = { height: 300, moving: false }

/** How far the view is raised when the keyboard covers `cover`. */
const raised = (cover: number, rest: number) => Math.max(0, cover - rest)

describe('placeAboveKeyboard', () => {
  it('has a reader at the end ride up with the keyboard from its first frame', () => {
    const { rest, covered } = placeAboveKeyboard(closed, atEnd, none)
    expect(covered).toEqual(none)
    expect(raised(20, rest!)).toBe(20)
    expect(placeAboveKeyboard(open, atEnd, covered).covered).toEqual({ top: 300, bottom: 0 })
  })

  it('keeps a reader who is scrolled up where they are', () => {
    const room = { ...atEnd, following: false }
    expect(placeAboveKeyboard(closed, room, none).rest).toBe(STILL)
    expect(placeAboveKeyboard(open, room, none).covered).toEqual({ top: 0, bottom: 300 })
    expect(placeAboveKeyboard(open, room, none).rest).toBe(300)
  })

  it('moves a short conversation only as far as the keyboard reaches it', () => {
    const short = { ...atEnd, slack: 200 }
    expect(placeAboveKeyboard(closed, short, none).rest).toBe(200)
    expect(placeAboveKeyboard(open, short, none).covered).toEqual({ top: 100, bottom: 200 })
    expect(placeAboveKeyboard(open, { ...atEnd, slack: 900 }, none).covered).toEqual({ top: 0, bottom: 300 })
  })

  it('leaves everything as it is while the keyboard moves, either way', () => {
    const covered = { top: 300, bottom: 0 }
    for (const keyboard of [opening, { height: 0, moving: true }]) {
      expect(placeAboveKeyboard(keyboard, atEnd, covered)).toEqual({ covered, rest: undefined })
    }
  })

  it('leaves the view alone for a reader who scrolls up under an open keyboard', () => {
    const covered = { top: 300, bottom: 0 }
    const room = { slack: 0, following: false, covered: 300 }
    expect(placeAboveKeyboard(open, room, covered)).toEqual({ covered, rest: 0 })
  })

  it('moves the view under an open keyboard only after the document has padded itself', () => {
    // Scrolled up with the keyboard open, then back at the end.
    const waiting = placeAboveKeyboard(open, { ...atEnd, covered: 0 }, { top: 0, bottom: 300 })
    expect(waiting).toEqual({ covered: { top: 300, bottom: 0 }, rest: undefined })
    expect(placeAboveKeyboard(open, { ...atEnd, covered: 300 }, waiting.covered).rest).toBe(0)
  })
})

describe('checkedRoom', () => {
  it('takes a well formed report and nothing else', () => {
    expect(checkedRoom(atEnd)).toEqual(atEnd)
    for (const bad of [undefined, null, {}, { ...atEnd, slack: -1 }, { ...atEnd, covered: NaN },
      { ...atEnd, following: 'yes' }]) expect(checkedRoom(bad)).toBeUndefined()
  })
})
