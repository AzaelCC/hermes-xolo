// Following output and Jump to latest (design 0005 §6.13, R36). The virtualizer keeps the view
// still when rows above it change size; this decides when the view moves with the output instead.
// Pure, so it is tested with a measured list and no DOM.

/** Within this many px of the end, the view is at the bottom. */
export const BOTTOM_THRESHOLD = 48

export interface ScrollView {
  scrollTop: number
  readonly scrollHeight: number
  readonly clientHeight: number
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
  /** THROWAWAY (#193): a row is animating open or closed until then. */
  let still = 0

  /** THROWAWAY (#193): follow by gliding while output is live. */
  let gliding = false
  let frame = 0

  const distance = (view: ScrollView) => view.scrollHeight - view.clientHeight - view.scrollTop
  const atBottom = (view: ScrollView) => distance(view) <= BOTTOM_THRESHOLD

  function pin(view: ScrollView): void {
    stop()
    view.scrollTop = view.scrollHeight
    lastTop = view.scrollTop
  }

  function stop(): void {
    if (frame !== 0) cancelAnimationFrame(frame)
    frame = 0
  }

  function glide(view: ScrollView): void {
    if (frame !== 0) return
    let before = performance.now()
    const tick = (now: number) => {
      frame = 0
      if (!following || touching || jumping || paused || held !== undefined) return
      // The reader moved up between two frames: that wins at once.
      if (view.scrollTop < lastTop - 1) {
        following = false
        return
      }
      const left = distance(view)
      if (left <= 1) return
      const share = 1 - Math.exp(-Math.max(8, now - before) / 70)
      before = now
      // Never further behind than this, however fast the stream.
      view.scrollTop += Math.max(left - 140, left * share, Math.min(left, 2))
      lastTop = view.scrollTop
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }

  /** The content or the viewport changed size: keeps the last line in view while following. */
  function update(view: ScrollView): void {
    // A hidden list has no geometry to act on.
    if (view.clientHeight === 0) return
    if (held !== undefined) {
      if (performance.now() < still) return
      if (view.scrollHeight === held) return
      held = undefined
      following = atBottom(view)
    }
    if (!following || touching || jumping || paused) return
    const left = distance(view)
    // Opening a session, or a change of a screen or more, is not something to watch go by.
    if (gliding && left > 0 && left < view.clientHeight) glide(view)
    else pin(view)
  }

  return {
    get following() { return following },
    get still() { return performance.now() < still },
    get paused() { return paused },
    /** A sheet is open over the list: output is not followed until it closes. */
    pause(on: boolean, view: ScrollView): void {
      if (paused === on) return
      paused = on
      if (!on) update(view)
    },
    /** Whether Jump to latest shows: the user is away from the bottom. */
    away: (view: ScrollView) => !following && !atBottom(view),
    update,
    setGliding(on: boolean): void { gliding = on },
    stop,

    /**
     * The view scrolled. Output only ever adds below, so only a move up leaves the bottom. Returns
     * whether the content moved under a finger: a pin to new output does not count.
     */
    scrolled(view: ScrollView): boolean {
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
    hold(view: ScrollView, forMs = 0): void {
      still = performance.now() + forMs
      if (!following) return
      following = false
      held = view.scrollHeight
    },

    /** A prompt was sent: show it, and follow what comes back. */
    follow(): void {
      following = true
      held = undefined
      jumping = false
    },

    /** A finger on the list owns the position. */
    touch(down: boolean, view: ScrollView): void {
      touching = down
      if (down) {
        jumping = false
        stop()
      } else update(view)
    },

    /** The user scrolls by wheel or key while an animated jump runs. */
    interrupt(): void {
      jumping = false
      stop()
    },

    /** Jump to latest: scrolls to the bottom and follows again. */
    jump(view: ScrollView, { reduceMotion, animate }: JumpOptions): void {
      following = true
      held = undefined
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
