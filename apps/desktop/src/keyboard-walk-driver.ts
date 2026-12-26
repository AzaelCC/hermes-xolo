// Drives the keyboard walk in Electron (design 0003 §7.4, §10.6): opens each route, presses Tab
// through it with the Chrome DevTools Protocol, and collects every stop for the report. Only main
// calls this, and only when `XOLO_KEYBOARD_WALK` is set, so the debugger never attaches otherwise.
import type { BrowserWindow } from 'electron'
import { APP_ORIGIN } from './app-protocol'
import {
  CAPTURE_REST, formatWalkReport, READ_STOP, type FocusIndicator, type WalkReport, type WalkStop
} from './keyboard-walk'

/** A route's app has rendered and its stores settled by then; the demo host answers in memory. */
const SETTLE_MS = 2000
/** One Tab, then time for the renderer to move focus and paint it. */
const TAB_SETTLE_MS = 120
/** Enough stops for any screen; a walk that never leaves the page stops at the first repeated stop. */
const MAX_STOPS = 200

const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

interface ReadStop {
  index: number | null
  element: string
  name: string
  indicator: FocusIndicator | null
}

async function pressTab(win: BrowserWindow): Promise<void> {
  const key = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 }
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  await wait(TAB_SETTLE_MS)
}

/**
 * A virtual list can have rows in the DOM without putting anything on screen. Check the real
 * demo transcript's geometry in Chromium before walking its focus stops (design 0005 §13.7).
 */
const CHECK_TRANSCRIPT = `(() => {
  const log = document.querySelector('[role="log"][aria-label="Conversation"]')
  if (!log || log.clientWidth === 0 || log.clientHeight === 0) {
    return 'The transcript has no visible viewport.'
  }
  const viewport = log.getBoundingClientRect()
  const newest = [...log.querySelectorAll('[data-index]')].at(-1)
  const row = newest?.getBoundingClientRect()
  if (!row || row.width === 0 || row.height === 0 ||
      row.top >= viewport.bottom || row.bottom <= viewport.top ||
      getComputedStyle(newest).visibility !== 'visible') {
    return 'The most recent transcript row is not visible.'
  }
  // Math is only typeset if KaTeX's own font reached the glyph (design 0005 §6.2, §13.7).
  const glyph = log.querySelector('.katex .mathnormal')
  if (glyph && !(getComputedStyle(glyph).fontFamily.startsWith('KaTeX_Math') &&
      [...document.fonts].some(face => face.family.replace(/"/g, '') === 'KaTeX_Math' && face.status === 'loaded'))) {
    return 'The math is not drawn in the KaTeX font.'
  }
  if (log.scrollHeight - log.clientHeight - log.scrollTop > 2) {
    return 'The transcript did not open at the bottom.'
  }
  return null
})()`

/** Walks each route in turn, stopping at the first repeated stop (Tab wraps) or when focus leaves. */
export async function keyboardWalk(
  win: BrowserWindow, routes: readonly string[]
): Promise<WalkReport> {
  const contents = win.webContents
  const results: Array<{ route: string, stops: WalkStop[] }> = []

  contents.debugger.attach('1.3')
  try {
    for (const route of routes) {
      await contents.loadURL(`${APP_ORIGIN}${route}`)
      await wait(SETTLE_MS)
      if (route === '/sessions/demo/s1') {
        const failure = await contents.executeJavaScript(CHECK_TRANSCRIPT) as string | null
        if (failure !== null) throw new Error(failure)
      }
      win.focus()
      contents.focus()
      // Start from the top even when a screen autofocuses a control, and snapshot its resting style
      // while it is unfocused.
      await contents.executeJavaScript('document.activeElement && document.activeElement.blur()')
      await contents.executeJavaScript(CAPTURE_REST)

      const stops: WalkStop[] = []
      const seen = new Set<number>()
      for (let step = 0; step < MAX_STOPS; step += 1) {
        await pressTab(win)
        const stop = (await contents.executeJavaScript(READ_STOP)) as ReadStop | null
        // Body means Tab left the page's controls, which is where the walk ends.
        if (stop === null) break
        if (stop.index !== null) {
          if (seen.has(stop.index)) break
          seen.add(stop.index)
        }
        stops.push({ element: stop.element, name: stop.name, indicator: stop.indicator })
      }
      results.push({ route, stops })
    }
  } finally {
    if (contents.debugger.isAttached()) contents.debugger.detach()
  }

  return formatWalkReport(results)
}
