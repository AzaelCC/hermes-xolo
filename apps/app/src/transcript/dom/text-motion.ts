// THROWAWAY (#193): how new reply text arrives. Words fade by the CSS Highlight API, lines by a
// mask. Neither changes the reply's DOM or its layout.
import { useContext, useLayoutEffect, type RefObject } from 'react'
import { FeelContext, type Feel } from './feel-context'

const FADE_MS = 150
const STEPS = 6
const LINE_MS = 180

/** Ranges of every reply fading right now, one highlight per opacity step. */
const fading = new Map<object, Range[][]>()

function paint(): void {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return
  for (let step = 0; step < STEPS; step++) {
    const ranges = [...fading.values()].flatMap(buckets => buckets[step] ?? [])
    if (ranges.length === 0) CSS.highlights.delete(`xolo-fade-${step}`)
    else CSS.highlights.set(`xolo-fade-${step}`, new Highlight(...ranges))
  }
}

function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode as Text)
  return nodes
}

function rangeOf(nodes: readonly Text[], start: number, end: number): Range | undefined {
  const range = document.createRange()
  let at = 0
  let started = false
  for (const node of nodes) {
    const next = at + node.length
    if (!started && start < next) {
      range.setStart(node, start - at)
      started = true
    }
    if (started && end <= next) {
      range.setEnd(node, end - at)
      return range
    }
    at = next
  }
  const last = nodes.at(-1)
  if (!started || !last) return undefined
  range.setEnd(last, last.length)
  return range
}

function seen(memory: Feel['memory'], id: string, length: number, streaming: boolean) {
  let entry = memory.text.get(id)
  if (!entry) {
    // A part met with text already in it is history, or a reload: nothing to play.
    entry = { length: streaming && length < 60 ? 0 : length, chunks: [] }
    memory.text.set(id, entry)
  }
  if (length > entry.length) entry.chunks.push({ start: entry.length, end: length, at: performance.now() })
  entry.length = length
  return entry
}

function fadeWords(box: HTMLElement, memory: Feel['memory'], id: string, streaming: boolean): () => void {
  const key = {}
  let frame = 0
  function draw(): void {
    cancelAnimationFrame(frame)
    frame = 0
    const nodes = textNodes(box)
    const length = nodes.reduce((sum, node) => sum + node.length, 0)
    const entry = seen(memory, id, length, streaming)
    const now = performance.now()
    entry.chunks = entry.chunks.filter(chunk => now - chunk.at < FADE_MS)
    const buckets: Range[][] = Array.from({ length: STEPS }, () => [])
    for (const chunk of entry.chunks) {
      const range = rangeOf(nodes, chunk.start, chunk.end)
      const step = Math.min(STEPS - 1, Math.max(0, Math.floor((now - chunk.at) / FADE_MS * STEPS)))
      if (range) buckets[step]!.push(range)
    }
    if (entry.chunks.length === 0) fading.delete(key)
    else {
      fading.set(key, buckets)
      frame = requestAnimationFrame(draw)
    }
    paint()
  }
  const observer = new MutationObserver(draw)
  observer.observe(box, { subtree: true, childList: true, characterData: true })
  draw()
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    fading.delete(key)
    paint()
  }
}

/** Where the line still being written starts, from the box's top. */
function writingTop(box: HTMLElement): number {
  const node = textNodes(box).findLast(candidate => candidate.data.trim() !== '')
  if (!node) return 0
  const range = document.createRange()
  const end = node.data.trimEnd().length
  range.setStart(node, end - 1)
  range.setEnd(node, end)
  const rect = range.getBoundingClientRect()
  const lineHeight = parseFloat(getComputedStyle(node.parentElement!).lineHeight) || rect.height
  return rect.top + rect.height / 2 - lineHeight / 2 - box.getBoundingClientRect().top
}

function revealLines(box: HTMLElement, state: { shown: number }, streaming: boolean): () => void {
  let frame = 0
  let from = state.shown
  let to = state.shown
  let began = 0
  function mask(p: number): void {
    const done = !streaming && p >= 1
    /* eslint-disable no-restricted-syntax -- mask alpha, not a colour anyone sees */
    const gradient = done ? ''
      : p >= 1
        ? `linear-gradient(to bottom, #000 ${to}px, transparent ${to}px)`
        : `linear-gradient(to bottom, #000 ${from}px, rgb(0 0 0 / ${Math.min(1, p * 1.8)}) ${from}px, ` +
          `rgb(0 0 0 / ${Math.max(0, p * 1.8 - 0.8)}) ${to}px, transparent ${to}px)`
    /* eslint-enable no-restricted-syntax */
    box.style.maskImage = gradient
    box.style.webkitMaskImage = gradient
    if (done) state.shown = Infinity
  }
  function tick(now: number): void {
    const p = Math.min(1, Math.max(0, (now - began) / LINE_MS))
    state.shown = from + (to - from) * p
    mask(p)
    frame = p < 1 ? requestAnimationFrame(tick) : 0
  }
  function measure(): void {
    const target = streaming ? writingTop(box) : box.scrollHeight
    if (began !== 0 && Math.abs(target - to) < 4) return
    cancelAnimationFrame(frame)
    from = Math.min(state.shown, target)
    to = target
    began = performance.now()
    mask(0)
    frame = requestAnimationFrame(tick)
  }
  const observer = new MutationObserver(measure)
  observer.observe(box, { subtree: true, childList: true, characterData: true })
  measure()
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}

const revealed = new WeakMap<Feel['memory'], Map<string, { shown: number }>>()

export function useTextMotion(box: RefObject<HTMLElement | null>, id: string, streaming: boolean): void {
  const { send, reduce, memory } = useContext(FeelContext)
  useLayoutEffect(() => {
    const element = box.current
    if (element === null || send === 'today' || reduce || typeof MutationObserver === 'undefined') return
    if (send === 'fly') {
      // A finished reply that never streamed here has nothing to fade.
      if (!streaming && !memory.text.has(id)) return
      return fadeWords(element, memory, id, streaming)
    }
    let states = revealed.get(memory)
    if (!states) revealed.set(memory, states = new Map())
    let state = states.get(id)
    if (!state) {
      if (!streaming) return
      states.set(id, state = { shown: 0 })
    } else if (!streaming && state.shown === Infinity) return
    // Finished and fully shown never masks again, on a scroll back or a remount.
    return revealLines(element, state, streaming)
  }, [box, id, memory, reduce, send, streaming])
}
