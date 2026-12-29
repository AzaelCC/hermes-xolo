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

  it('raises a short conversation for a bar that arrives under the keyboard, and not back when it leaves', () => {
    const fits = placeAboveKeyboard(open, { ...atEnd, slack: 320 }, none).covered
    expect(fits).toEqual({ top: 0, bottom: 300 })
    // The bar takes 36 px of the room under the last line.
    const taken = placeAboveKeyboard(open, { slack: 284, following: true, covered: 0 }, fits).covered
    expect(taken).toEqual({ top: 16, bottom: 284 })
    expect(placeAboveKeyboard(open, { slack: 320, following: true, covered: 16 }, taken).covered).toEqual(taken)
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

  it.each([
    // [who, padding before, following, padding after the keyboard grows from 300 to 350]
    ['scrolled up under the open keyboard', { top: 300, bottom: 0 }, false, { top: 350, bottom: 0 }],
    ['scrolled up before it opened', { top: 0, bottom: 300 }, false, { top: 50, bottom: 300 }],
    ['at the end', { top: 300, bottom: 0 }, true, { top: 350, bottom: 0 }]
  ])('does not move the view after a keyboard changes height, for a reader %s', (_, before, following, after) => {
    // The view stands where the motion left it: raised by what the keyboard covers past the foot.
    const room = { slack: 0, following, covered: after.top }
    expect(placeAboveKeyboard({ height: 350, moving: false }, room, before)).toEqual({ covered: after, rest: before.bottom })
    expect(raised(350, before.bottom)).toBe(after.top)
  })

  it('lowers the view only as far as a shorter keyboard needs', () => {
    const room = { slack: 0, following: false, covered: 250 }
    expect(placeAboveKeyboard({ height: 250, moving: false }, room, { top: 300, bottom: 0 }))
      .toEqual({ covered: { top: 250, bottom: 0 }, rest: 0 })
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
