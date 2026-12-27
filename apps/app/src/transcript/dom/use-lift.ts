import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { LIFT_PADDING, liftedRect, placeLift, type Box, type LiftRect, type LiftRequest, type Space } from './lift'

/** The text of a message, which is what is lifted: all of it, with the tool rows between. */
function textBox(message: Element): Box | undefined {
  const boxes = Array.from(message.querySelectorAll('[data-press]'), part => part.getBoundingClientRect())
  if (boxes.length === 0) return undefined
  return {
    left: Math.min(...boxes.map(box => box.left)),
    top: Math.min(...boxes.map(box => box.top)),
    right: Math.max(...boxes.map(box => box.right)),
    bottom: Math.max(...boxes.map(box => box.bottom))
  }
}

/**
 * Holds the lifted message clear of the sheet and reports where it shows. It moves the content with
 * a transform, never by scrolling, so closing the sheet leaves the reader where they were.
 */
export function useLift(
  scroller: RefObject<HTMLDivElement | null>,
  content: RefObject<HTMLDivElement | null>,
  lift: LiftRequest | undefined,
  report: (itemId: string, rect: LiftRect | null) => Promise<void>
) {
  /** The move in force, and the request and viewport it was worked out for. */
  const applied = useRef<{ key: string; shift: number; space: Space }>({ key: '', shift: 0, space: { top: 0, bottom: 0 } })
  const sent = useRef('')
  const latest = useRef({ lift, report })
  latest.current = { lift, report }

  const measure = useCallback(() => {
    const view = scroller.current
    const moved = content.current
    if (view === null || moved === null) return
    const { lift: request, report: send } = latest.current
    if (request === undefined) {
      moved.style.transform = ''
      applied.current = { key: '', shift: 0, space: { top: 0, bottom: 0 } }
      sent.current = ''
      return
    }
    const message = Array.from(view.querySelectorAll('[data-message-id]'))
      .find(element => element.getAttribute('data-message-id') === request.id)
    const text = message && textBox(message)
    let rect: LiftRect | null = null
    if (message && text) {
      const origin = view.getBoundingClientRect()
      // A user's message is its bubble, which has its own room.
      const pad = message.querySelector('[data-press]')?.tagName === 'P' ? 0 : LIFT_PADDING
      const box = {
        left: text.left - origin.left - pad, right: text.right - origin.left + pad,
        top: text.top - origin.top - pad, bottom: text.bottom - origin.top + pad
      }
      const { key, shift } = applied.current
      // Where the message is without the move in force.
      const resting = { ...box, top: box.top - shift, bottom: box.bottom - shift }
      // Worked out once for a sheet and a viewport: a reply still streaming stays put and grows.
      const next = `${request.id} ${request.above} ${request.below} ${view.clientWidth} ${view.clientHeight}`
      if (next !== key) applied.current = { key: next, ...placeLift(resting, request, view.clientHeight) }
      const { shift: target, space } = applied.current
      moved.style.transform = target === 0 ? '' : `translateY(${target}px)`
      rect = liftedRect({ ...resting, top: resting.top + target, bottom: resting.bottom + target }, space)
    }
    const told = JSON.stringify([request.id, rect])
    if (told === sent.current) return
    sent.current = told
    void send(request.id, rect).catch(() => {})
  }, [content, scroller])

  // Every change of the list's size renders the transcript.
  useLayoutEffect(measure)
  // The viewport changes without a render: the keyboard leaves as the sheet opens.
  const active = lift !== undefined
  useEffect(() => {
    const view = scroller.current
    if (!active || view === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(view)
    view.addEventListener('scroll', measure)
    return () => {
      observer.disconnect()
      view.removeEventListener('scroll', measure)
    }
  }, [active, measure, scroller])
}
