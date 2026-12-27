import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { MessageBox } from '../lift'
import { messageBox } from './message-box'

/**
 * While a sheet is open on a message, says where the message is each time that changes: the keyboard
 * leaving resizes the view, and a reply still streaming grows.
 */
export function useMessageBox(
  scroller: RefObject<HTMLDivElement | null>,
  lifted: string | undefined,
  report: (itemId: string, box: MessageBox | null) => Promise<void>
) {
  const sent = useRef('')
  const latest = useRef({ lifted, report })
  latest.current = { lifted, report }

  const measure = useCallback(() => {
    const { lifted: id, report: send } = latest.current
    if (id === undefined) {
      sent.current = ''
      return
    }
    const box = messageBox(scroller.current, id)
    const told = JSON.stringify([id, box])
    if (told === sent.current) return
    sent.current = told
    void send(id, box).catch(() => {})
  }, [scroller])

  // Every change of the list's size renders the transcript.
  useLayoutEffect(measure)
  // The viewport changes without a render.
  const active = lifted !== undefined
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
