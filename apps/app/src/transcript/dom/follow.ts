// Following output and Jump to latest (design 0005 §6.13, R36). The virtualizer keeps the view
// still when rows above it change size; this decides when the view moves with the output instead.
// Pure, so it is tested with a measured list and no DOM.

/** Within this many px of the end, the view is at the bottom. */
export const BOTTOM_THRESHOLD = 48

export interface ScrollView {
  scrollTop: number
  readonly scrollHeight: number
  readonly clientHeight: number
  /** The transcript's width. A change reflows every row, which is not the user scrolling. */
  readonly clientWidth: number
}

export interface JumpOptions {
  reduceMotion: boolean
  /** The list's animated scroll to its end. `onSettled` runs when it arrives or is interrupted. */
  animate(onSettled: () => void): void
}

export function createFollower() {
  let following = true
  let lastTop = 0
  let touching = false
  let jumping = false
  let paused = false
  /** The content height when the user opened or closed a row, until that changes it. */
  let held: number | undefined
  /** The last width seen; until the layout settles, its scroll events are not the user's. */
  let width: number | undefined
  let resizing = false

  const distance = (view: ScrollView) => view.scrollHeight - view.clientHeight - view.scrollTop
  const atBottom = (view: ScrollView) => distance(view) <= BOTTOM_THRESHOLD

  function pin(view: ScrollView): void {
    view.scrollTop = view.scrollHeight
    lastTop = view.scrollTop
  }

  /** Notes a change of width. Its reflow moves the scroll position, but the user did not scroll. */
  function noteWidth(view: ScrollView): void {
    if (width === undefined) width = view.clientWidth
    else if (view.clientWidth !== width) {
      width = view.clientWidth
      resizing = true
    }
  }

  /** The content or the viewport changed size: keeps the last line in view while following. */
  function update(view: ScrollView): void {
    noteWidth(view)
    // A hidden list has no geometry to act on.
    if (view.clientHeight === 0) return
    if (held !== undefined) {
      if (view.scrollHeight === held) return
      held = undefined
      following = atBottom(view)
    }
    if (following && !touching && !jumping && !paused) pin(view)
  }

  return {
    get following() { return following },
    get paused() { return paused },
    /** A finger or an animated jump owns the position. */
    get moving() { return touching || jumping },
    /** Whether a change of width is still laying the rows out. */
    get resizing() { return resizing },
    /** The layout has settled after a change of width. */
    widthSettled(): void {
      resizing = false
    },
    /** Records a position the layout chose, so its scroll event is not read as the user's. */
    placed(view: ScrollView): void {
      lastTop = view.scrollTop
    },
    /** A sheet is open over the list: output is not followed until it closes. */
    pause(on: boolean, view: ScrollView): void {
      if (paused === on) return
      paused = on
      if (!on) update(view)
    },
    /** Whether Jump to latest shows: the user is away from the bottom. */
    away: (view: ScrollView) => !following && !atBottom(view),
    update,

    /**
     * The view scrolled. Output only ever adds below, so only a move up leaves the bottom. Returns
     * whether the content moved under a finger: a pin to new output does not count.
     */
    scrolled(view: ScrollView): boolean {
      noteWidth(view)
      // While a width change reflows the rows, a scroll the browser makes is not the user
      // leaving the end or scrolling up. Following stays at the end.
      if (resizing && !touching) {
        if (following && !jumping && !paused) pin(view)
        else lastTop = view.scrollTop
        return false
      }
      // Pinning records where it scrolled to, so its own scroll event is not a move.
      const moved = Math.abs(view.scrollTop - lastTop) > 0.5
      const movedUp = view.scrollTop < lastTop - 0.5
      lastTop = view.scrollTop
      if (jumping) return moved
      if (atBottom(view)) {
        following = true
        held = undefined
      } else if (movedUp) following = false
      return moved
    },

    /** The user opens or closes a row: what that adds is not new output to follow. */
    hold(view: ScrollView): void {
      if (!following) return
      following = false
      held = view.scrollHeight
    },

    /** A prompt was sent: show it, and follow what comes back. */
    follow(): void {
      following = true
      held = undefined
      jumping = false
      resizing = false
    },

    /** A finger on the list owns the position. */
    touch(down: boolean, view: ScrollView): void {
      touching = down
      if (down) {
        jumping = false
        resizing = false
      } else update(view)
    },

    /** The user scrolls by wheel or key while an animated jump runs. */
    interrupt(): void {
      jumping = false
      resizing = false
    },

    /** Jump to latest: scrolls to the bottom and follows again. */
    jump(view: ScrollView, { reduceMotion, animate }: JumpOptions): void {
      following = true
      held = undefined
      resizing = false
      if (reduceMotion) {
        jumping = false
        pin(view)
        return
      }
      jumping = true
      animate(() => {
        if (!jumping) return
        jumping = false
        update(view)
      })
    }
  }
}

export type Follower = ReturnType<typeof createFollower>
