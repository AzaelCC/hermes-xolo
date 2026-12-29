import { Virtualizer } from '@tanstack/react-virtual'
import { act, renderHook } from '@testing-library/react-native'
import { afterEach, expect, it, vi } from 'vitest'
import type { TranscriptItem } from '../model'
import { createOpenStore } from './row-state'
import { useFollow } from './use-follow'

afterEach(() => { vi.unstubAllGlobals() })

const user = (id: string, status?: 'sending'): TranscriptItem =>
  ({ kind: 'user', id, ordinal: 0, text: id, ...(status && { status }) })
const rows = (count: number) => Array.from({ length: count }, (_, index) => user(`u:${index}`))

/**
 * The real virtual list, measured by hand, over a scroller that clamps as a browser does. A row is
 * 100 px high, the viewport 400, and a scroll event is delivered only when `scrolled` is called.
 */
async function mount({ reduceMotion = false, onMoved }: { reduceMotion?: boolean; onMoved?: () => void } = {}) {
  const frames = new Map<number, () => void>()
  let nextFrame = 1
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: reduceMotion }),
    requestAnimationFrame: (callback: () => void) => {
      const id = nextFrame++
      frames.set(id, callback)
      return id
    },
    cancelAnimationFrame: (id: number) => { frames.delete(id) }
  })
  let items = rows(20)
  let offset = 0
  let paddingStart = 0
  let report: (offset: number, isScrolling: boolean) => void = () => {}
  const open = createOpenStore()
  const view = {
    get scrollTop() { return offset },
    set scrollTop(next: number) { offset = Math.max(0, Math.min(next, view.scrollHeight - view.clientHeight)) },
    get scrollHeight() { return list.getTotalSize() },
    clientHeight: 400,
    clientWidth: 400,
    offsetHeight: 400
  }
  const options = () => ({
    count: items.length,
    getScrollElement: () => view as unknown as HTMLDivElement,
    estimateSize: () => 100,
    paddingStart,
    getItemKey: (index: number) => items[index]!.id,
    anchorTo: 'end' as const,
    scrollEndThreshold: -1,
    observeElementRect: (_: unknown, done: (rect: { width: number; height: number }) => void) => {
      done({ width: 400, height: 400 })
    },
    observeElementOffset: (_: unknown, done: typeof report) => { report = done },
    scrollToFn: (to: number, { adjustments = 0 }: { adjustments?: number }) => { view.scrollTop = to + adjustments }
  })
  const list: Virtualizer<HTMLDivElement, Element> = new Virtualizer(options())
  const scrollToEnd = vi.spyOn(list, 'scrollToEnd').mockImplementation(() => {})
  list._willUpdate()
  list.getTotalSize()
  const ref = { current: view as unknown as HTMLDivElement }
  let paused = false
  const hook = await renderHook(
    ({ items: next }: { items: TranscriptItem[] }) => useFollow(ref, list, next, open, onMoved, paused),
    { initialProps: { items } }
  )
  const scrolled = () => act(async () => {
    report(view.scrollTop, false)
    hook.result.current.handlers.onScroll()
  })
  return {
    view, list, open, scrollToEnd, hook,
    bottom: () => view.scrollHeight - view.clientHeight,
    scrolled,
    async scrollTo(top: number) {
      view.scrollTop = top
      await scrolled()
    },
    /** A row measures at `height`, and the component renders for it. */
    async resize(index: number, height: number) {
      await act(async () => { list.resizeItem(index, height) })
      await hook.rerender({ items: [...items] })
    },
    /** The padding above the rows changes, as for a keyboard over the view. */
    async padTop(next: number) {
      paddingStart = next
      list.setOptions(options())
      await act(async () => { list._willUpdate() })
      await hook.rerender({ items: [...items] })
    },
    /** The rows on screen re-measure at `height` after the width changes. */
    async reflow(height: number) {
      const mounted = list.getVirtualItems().map(item => item.index)
      await act(async () => {
        for (const index of mounted) list.resizeItem(index, height)
      })
      await hook.rerender({ items: [...items] })
    },
    /** Lets the two frames after a width change run. */
    async settle() {
      await act(async () => {
        for (let turn = 0; turn < 3; turn++) {
          const pending = [...frames.values()]
          frames.clear()
          for (const callback of pending) callback()
        }
      })
    },
    async pause(next: boolean) {
      paused = next
      await hook.rerender({ items })
    },
    async append(item: TranscriptItem) {
      items = [...items, item]
      list.setOptions(options())
      list.getTotalSize()
      await hook.rerender({ items })
    }
  }
}

it('opens at the bottom and follows a growing item there', async () => {
  const test = await mount()
  expect(test.view.scrollTop).toBe(test.bottom())
  await test.resize(19, 500)
  expect(test.view.scrollTop).toBe(test.bottom())
  await test.scrolled()
  // 48 px from the end still counts as the bottom.
  await test.scrollTo(test.bottom() - 48)
  await test.resize(19, 900)
  expect(test.view.scrollTop).toBe(test.bottom())
  expect(test.hook.result.current.away).toBe(false)
})

it('stays put while scrolled up, when a row below grows or one is appended', async () => {
  const test = await mount()
  await test.scrollTo(600)
  expect(test.hook.result.current.away).toBe(true)
  await test.resize(19, 700)
  await test.append(user('u:20'))
  await test.resize(15, 300)
  expect(test.view.scrollTop).toBe(600)
})

it('keeps the reader still when a row above the viewport re-measures', async () => {
  const test = await mount()
  await test.resize(2, 100)
  await test.scrollTo(600)
  await test.resize(2, 250)
  expect(test.view.scrollTop).toBe(750)
})

it('does not take a move made by new output, before its scroll event, as the user leaving', async () => {
  const test = await mount()
  await test.scrolled()
  // The pin's scroll event arrives after more output was laid out and before the next render.
  await act(async () => { test.list.resizeItem(19, 600) })
  await test.scrolled()
  await test.hook.rerender({ items: rows(20) })
  expect(test.view.scrollTop).toBe(test.bottom())
})

it('leaves the view where it is when the user opens a row at the bottom', async () => {
  const test = await mount()
  const before = test.view.scrollTop
  await act(async () => { test.open.toggle('row:1') })
  await test.resize(19, 500)
  expect(test.view.scrollTop).toBe(before)
  expect(test.hook.result.current.away).toBe(true)
})

it('does not move under a finger, and catches up when it lifts', async () => {
  const test = await mount()
  const before = test.view.scrollTop
  await act(async () => { test.hook.result.current.handlers.onTouchStart({ touches: [{}] }) })
  await test.resize(19, 300)
  expect(test.view.scrollTop).toBe(before)
  await act(async () => { test.hook.result.current.handlers.onTouchEnd({ touches: [] }) })
  expect(test.view.scrollTop).toBe(test.bottom())
})

it('does not follow output while a sheet is open, and catches up when it closes', async () => {
  const test = await mount()
  const before = test.view.scrollTop
  await test.pause(true)
  await test.resize(19, 300)
  expect(test.view.scrollTop).toBe(before)
  await test.pause(false)
  expect(test.view.scrollTop).toBe(test.bottom())
})

it.each([['sending', user('u:local:0', 'sending')], ['already admitted', user('u:local:0')]])(
  'scrolls to the bottom for a prompt that is %s', async (_, sent) => {
    const test = await mount()
    await test.scrollTo(200)
    await test.append(sent)
    expect(test.view.scrollTop).toBe(test.bottom())
    expect(test.hook.result.current.away).toBe(false)
    // The same prompt is not sent twice.
    await test.scrollTo(200)
    await test.resize(19, 300)
    expect(test.view.scrollTop).toBe(200)
  }
)

it('animates to the latest and resumes following when it arrives', async () => {
  const test = await mount()
  await test.scrollTo(200)
  await act(async () => { test.hook.result.current.jump() })
  expect(test.hook.result.current.away).toBe(false)
  expect(test.scrollToEnd).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
  // On the way there the view is far from the end, and a render must not cut the animation short.
  await test.scrollTo(400)
  await test.resize(19, 300)
  expect(test.view.scrollTop).toBe(400)
  expect(test.hook.result.current.away).toBe(false)
  await act(async () => { test.scrollToEnd.mock.calls[0]![0]!.onSettled!(true) })
  expect(test.view.scrollTop).toBe(test.bottom())
})

it('jumps without animating under reduce motion, and follows from there', async () => {
  const test = await mount({ reduceMotion: true })
  await test.scrollTo(200)
  await act(async () => { test.hook.result.current.jump() })
  expect(test.scrollToEnd).not.toHaveBeenCalled()
  expect(test.view.scrollTop).toBe(test.bottom())
  expect(test.hook.result.current.away).toBe(false)
  await test.resize(19, 300)
  expect(test.view.scrollTop).toBe(test.bottom())
})

it('stays where the user takes it when a wheel interrupts the animation', async () => {
  const test = await mount()
  await test.scrollTo(600)
  await act(async () => { test.hook.result.current.jump() })
  await test.scrollTo(700)
  await act(async () => { test.hook.result.current.handlers.onWheel() })
  await test.scrollTo(500)
  expect(test.hook.result.current.away).toBe(true)
})

it('reports a move of the view, but not the pin that follows new output', async () => {
  const moved = vi.fn()
  const test = await mount({ onMoved: moved })
  await test.scrolled()
  moved.mockClear()
  await test.resize(19, 500)
  await test.scrolled()
  expect(moved).not.toHaveBeenCalled()
  await test.scrollTo(600)
  expect(moved).toHaveBeenCalledOnce()
})

it.each([['at the end', 1600], ['scrolled up', 600]])(
  'keeps the text where it is when the padding above it comes and goes, %s', async (_, from) => {
    const test = await mount()
    await test.scrollTo(from)
    const before = test.view.scrollTop
    await test.padTop(300)
    await test.scrolled()
    expect(test.view.scrollTop).toBe(before + 300)
    await test.padTop(0)
    await test.scrolled()
    expect(test.view.scrollTop).toBe(before)
  })

it('keeps the end when the width changes and the layout moves the scroll position', async () => {
  const test = await mount()
  expect(test.view.scrollTop).toBe(test.bottom())
  test.view.clientWidth = 300
  // Android's WebView reports a scroll as it lays out the new orientation.
  await test.scrollTo(0)
  expect(test.hook.result.current.away).toBe(false)
  await test.reflow(150)
  await test.settle()
  expect(test.view.scrollTop).toBe(test.bottom())
  expect(test.hook.result.current.away).toBe(false)
})

it('keeps the end when the width changes and the rows get shorter', async () => {
  const test = await mount()
  test.view.clientWidth = 500
  await test.reflow(60)
  await test.scrolled()
  await test.settle()
  expect(test.view.scrollTop).toBe(test.bottom())
  expect(test.hook.result.current.away).toBe(false)
})

it('keeps the message being read in view when the width changes', async () => {
  const test = await mount()
  await test.scrollTo(650)
  const before = test.list.getVirtualItemForOffset(test.view.scrollTop)!
  const offset = test.view.scrollTop - before.start
  expect(before.index).toBe(6)
  expect(offset).toBe(50)
  test.view.clientWidth = 300
  // A reflow scroll from the WebView, as when the phone rotates, must not move the reader.
  await test.scrollTo(0)
  await test.reflow(150)
  await test.settle()
  const after = test.list.getVirtualItemForOffset(test.view.scrollTop)!
  expect(after.index).toBe(6)
  expect(test.view.scrollTop - after.start).toBeCloseTo(offset)
})

it('lets the reader scroll up again once the width settles', async () => {
  const test = await mount()
  test.view.clientWidth = 300
  await test.scrollTo(0)
  await test.reflow(150)
  await test.settle()
  const top = test.bottom() - 500
  await test.scrollTo(top)
  expect(test.view.scrollTop).toBe(top)
  expect(test.hook.result.current.away).toBe(true)
})

it('hands control back at once when the reader touches during a resize', async () => {
  const test = await mount()
  test.view.clientWidth = 300
  await test.scrollTo(0)
  await act(async () => { test.hook.result.current.handlers.onTouchStart({ touches: [{}] }) })
  await act(async () => { test.hook.result.current.handlers.onTouchEnd({ touches: [] }) })
  const top = test.bottom() - 500
  await test.scrollTo(top)
  expect(test.view.scrollTop).toBe(top)
  expect(test.hook.result.current.away).toBe(true)
})
