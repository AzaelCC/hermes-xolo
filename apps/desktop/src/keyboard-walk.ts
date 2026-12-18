// The Electron keyboard walk's report and its page scripts (design 0003 §7.4, §10.6; DESIGN.md ›
// Checking your screen). The report is pure so it is unit-tested; the page scripts read the focused
// element and whether it draws a focus indicator.

/** How a stop shows focus: §7.4's ring, or a text field's (and the composer's) `focusRing` edge. */
export type FocusIndicator = 'ring' | 'edge'

export interface WalkStop {
  /** The focused element, such as `button` or `div[role="button"]`. */
  element: string
  /** Its accessible name, empty when the element has none. */
  name: string
  /** The indicator drawn at this stop, or `null` when none is. */
  indicator: FocusIndicator | null
}

export interface WalkRoute {
  route: string
  stops: WalkStop[]
}

export interface WalkReport {
  /** The report main prints: a line per stop, then a summary. */
  text: string
  stops: number
  failures: number
}

/** `XOLO_KEYBOARD_WALK` names the routes, comma-separated, as in `/ /sessions/demo/s1`. */
export function parseWalkRoutes(value: string | undefined): string[] {
  if (value === undefined) return []
  return value
    .split(',')
    .map(route => route.trim())
    .filter(route => route !== '')
    .map(route => route.startsWith('/') ? route : `/${route}`)
}

/** A stop passes when it has a name and an indicator; either missing fails it. */
export function isWalkStopPassing(stop: WalkStop): boolean {
  return stop.name.trim() !== '' && stop.indicator !== null
}

/**
 * The report for a walk. A route that yielded no stop fails: an empty route would otherwise pass
 * silently, which is the false pass this check exists to catch.
 */
export function formatWalkReport(routes: readonly WalkRoute[]): WalkReport {
  const lines: string[] = []
  let stops = 0
  let failures = 0
  for (const { route, stops: routeStops } of routes) {
    if (lines.length > 0) lines.push('')
    lines.push(route)
    if (routeStops.length === 0) {
      lines.push('  FAIL  no focusable stops')
      failures += 1
      continue
    }
    for (const stop of routeStops) {
      stops += 1
      const passing = isWalkStopPassing(stop)
      if (!passing) failures += 1
      const indicator = stop.indicator ?? 'no indicator'
      lines.push(`  ${passing ? 'PASS' : 'FAIL'}  ${stop.element}  ${JSON.stringify(stop.name)}  ${indicator}`)
    }
  }
  lines.push('')
  lines.push(`${stops} ${stops === 1 ? 'stop' : 'stops'}, ${failures} failed`)
  return { text: lines.join('\n'), stops, failures }
}

export function walkExitCode(report: WalkReport): number {
  return report.failures === 0 ? 0 : 1
}

/**
 * Rejects when `work` has not settled within `ms`, so a page that never finishes loading or
 * answering fails the command instead of hanging it. The work's own rejection passes through.
 */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`The keyboard walk did not finish within ${ms} ms.`)), ms
    )
    work.then(
      value => {
        clearTimeout(timer)
        resolve(value)
      },
      error => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/**
 * Records each tabbable element's unfocused style before the walk starts. The indicator predicate
 * compares against these, so a field's resting border or an always-present outline never counts as
 * focus (the false pass issue #44 calls out). A scroll container that Chromium focuses on its own
 * has no tabindex, so it is captured by its overflow rather than by a selector.
 */
export const CAPTURE_REST = `
(() => {
  const snapshot = element => {
    const style = getComputedStyle(element)
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
      borderColor: style.borderTopColor,
      borderWidth: style.borderTopWidth,
      boxShadow: style.boxShadow
    }
  }
  const selector = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'
  // Chromium makes a box that scrolls its overflow a tab stop of its own, with no tabindex
  // attribute, so the selector above misses it (issue #123). Capture those too.
  const scrolls = element => {
    const style = getComputedStyle(element)
    const overflows = (overflow, content, viewport) =>
      (overflow === 'auto' || overflow === 'scroll') && content > viewport
    return overflows(style.overflowX, element.scrollWidth, element.clientWidth) ||
      overflows(style.overflowY, element.scrollHeight, element.clientHeight)
  }
  const rest = new WeakMap()
  const index = new WeakMap()
  let next = 0
  const capture = element => {
    if (!index.has(element)) index.set(element, next++)
    if (!rest.has(element)) rest.set(element, snapshot(element))
    // The switch and composite text fields can draw focus on their visible container.
    const parent = element.parentElement
    if (parent && !rest.has(parent) &&
        (element.matches('input[role="switch"]') || parent.hasAttribute('data-xolo-focus-edge'))) {
      rest.set(parent, snapshot(parent))
    }
  }
  for (const element of document.querySelectorAll(selector)) capture(element)
  for (const element of document.querySelectorAll('*')) if (scrolls(element)) capture(element)
  // A node mounted after the capture starts has no resting snapshot yet. Record it as it arrives,
  // while it is still unfocused, so its always-present outline cannot pass as a focus ring.
  const observer = new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue
        if (node.matches(selector) || scrolls(node)) capture(node)
        for (const child of node.querySelectorAll(selector)) capture(child)
        for (const child of node.querySelectorAll('*')) if (scrolls(child)) capture(child)
      }
      // A scroller already in the page starts to overflow when a child grows it, so a mutation
      // does not have to add the scroller itself. (A false FAIL, never a false PASS, if missed.)
      for (let ancestor = record.target; ancestor; ancestor = ancestor.parentElement) {
        if (ancestor.nodeType === Node.ELEMENT_NODE && scrolls(ancestor)) capture(ancestor)
      }
    }
  })
  observer.observe(document.documentElement, { childList: true, subtree: true })
  window.__xoloKeyboardWalk = { rest, index }
})()
`

/**
 * Reads the active element. Returns `null` on body, which means Tab has left the page and the walk
 * is done. The name follows the accessible name computation closely enough for the app's controls
 * (aria-labelledby, aria-label, a label, alt, title, then its text), and the indicator is a visible
 * 2 px ring offset 2 px that was not there at rest, or a text field whose edge changed on focus.
 */
export const READ_STOP = `
(() => {
  const state = window.__xoloKeyboardWalk
  const element = document.activeElement
  if (!element || element === document.body || element === document.documentElement) return null

  const textOf = node => (node.textContent || '').replace(/\\s+/g, ' ').trim()
  const nameOf = () => {
    const labelledBy = element.getAttribute('aria-labelledby')
    if (labelledBy) {
      const named = labelledBy.split(/\\s+/)
        .map(id => document.getElementById(id))
        .filter(Boolean)
        .map(textOf)
        .join(' ')
        .trim()
      if (named) return named
    }
    const label = element.getAttribute('aria-label')
    if (label && label.trim()) return label.trim()
    if (element.id) {
      const forLabel = document.querySelector('label[for="' + CSS.escape(element.id) + '"]')
      if (forLabel) {
        const named = textOf(forLabel)
        if (named) return named
      }
    }
    const wrapping = element.closest('label')
    if (wrapping) {
      const named = textOf(wrapping)
      if (named) return named
    }
    const alt = element.getAttribute('alt')
    if (alt && alt.trim()) return alt.trim()
    const title = element.getAttribute('title')
    if (title && title.trim()) return title.trim()
    // A text box never takes its name from its content (a pre-filled value is not a label).
    if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT') return ''
    return textOf(element)
  }

  const visibleColour = value => {
    if (!value || value === 'transparent' || value === 'none') return false
    const match = /^rgba?\\(([^)]+)\\)$/.exec(value)
    if (!match) return true
    const parts = match[1].split(',').map(part => parseFloat(part))
    return parts.length < 4 || parts[3] > 0.05
  }

  const drawnOutline = style =>
    style.outlineStyle !== 'none' &&
    parseFloat(style.outlineWidth) >= 2 &&
    parseFloat(style.outlineOffset || '0') >= 2 &&
    visibleColour(style.outlineColor)

  const ring = () => {
    const owner = element.matches('input[role="switch"]') && element.parentElement
      ? element.parentElement
      : element
    const style = getComputedStyle(owner)
    if (!drawnOutline(style)) return false
    const rest = state ? state.rest.get(owner) : undefined
    // Fail closed without a resting snapshot: an outline that was always there must not pass.
    if (!rest) return false
    return style.outlineStyle !== rest.outlineStyle ||
      parseFloat(style.outlineWidth) !== parseFloat(rest.outlineWidth) ||
      style.outlineColor !== rest.outlineColor
  }

  const textField = () => {
    const type = (element.getAttribute('type') || 'text').toLowerCase()
    const types = ['text', 'search', 'email', 'password', 'tel', 'url', 'number']
    return element.tagName === 'TEXTAREA' || (element.tagName === 'INPUT' && types.indexOf(type) !== -1)
  }

  const edgeChanged = owner => {
    const style = getComputedStyle(owner)
    const rest = state ? state.rest.get(owner) : undefined
    if (!rest) return false
    const borderChanged = style.borderTopColor !== rest.borderColor || style.borderTopWidth !== rest.borderWidth
    const borderDrawn = parseFloat(style.borderTopWidth) > 0 && visibleColour(style.borderTopColor)
    const shadowDrawn = style.boxShadow !== 'none' && style.boxShadow !== rest.boxShadow
    return (borderChanged && borderDrawn) || shadowDrawn
  }

  const edge = () => {
    if (!textField()) return false
    const parent = element.parentElement
    return edgeChanged(element) || (parent?.hasAttribute('data-xolo-focus-edge') && edgeChanged(parent))
  }

  const indicator = ring() ? 'ring' : edge() ? 'edge' : null
  const role = element.getAttribute('role')
  const tag = element.tagName.toLowerCase()
  return {
    index: state ? (state.index.get(element) ?? null) : null,
    element: role ? tag + '[role="' + role + '"]' : tag,
    name: nameOf(),
    indicator
  }
})()
`
