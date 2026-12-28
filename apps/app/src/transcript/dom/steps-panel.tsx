// THROWAWAY (#193): the steps over the conversation, which keeps its height. `sheet` dims what is
// behind; `settle` grows out of the bar.
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lineText, workParts } from '../../feel/steps'
import type { TurnItem } from '../model'
import { FeelContext } from './feel-context'
import { Glyph } from './glyph'
import { createOpenStore, RowContext } from './row-state'
import { WorkPart } from './turn-work'

const EASE = 'cubic-bezier(0.2, 0, 0, 1)'

export function StepsPanel({ item, open, inset, onClose, onGone }: {
  item: TurnItem
  open: boolean
  /** What the activity bar covers. */
  inset: number
  onClose(): void
  onGone(): void
}) {
  const { steps, reduce } = useContext(FeelContext)
  const { copy } = useContext(RowContext)
  const [store] = useState(createOpenStore)
  const rows = useMemo(() => ({ open: store, copy }), [copy, store])
  const drawer = steps !== 'sheet'
  const running = item.state === 'running'
  const panel = useRef<HTMLDivElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const progress = useRef<Animation[]>([])
  // The drawer grows from the bar, and keeps that footing when the bar leaves under it.
  const footing = useRef(inset)
  if (running) footing.current = inset
  const wasRunning = useRef(running)
  const closing = useRef(false)
  const frame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const leave = useRef({ onClose, onGone })
  leave.current = { onClose, onGone }

  // The turn ends with the drawer open: it closes into the turn's end line, following the line
  // while the transcript under it settles.
  useLayoutEffect(() => {
    const ended = wasRunning.current && !running
    wasRunning.current = running
    const element = panel.current
    const shell = element?.closest('.xolo-shell')
    if (!ended || !drawer || !open || !element || !shell || typeof element.animate !== 'function') return
    closing.current = true
    for (const animation of progress.current) animation.cancel()
    element.style.pointerEvents = 'none'
    leave.current.onClose()
    if (reduce) {
      element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: 'forwards' })
        .onfinish = () => leave.current.onGone()
      return
    }
    const from = element.getBoundingClientRect()
    let began = 0
    const tick = (now: number) => {
      began ||= now
      const p = Math.min(1, (now - began) / 260)
      const e = 1 - (1 - p) ** 3
      const line = shell.querySelector(`[data-turn-line="${CSS.escape(item.id)}"]`)?.getBoundingClientRect()
      const top = Math.max(shell.getBoundingClientRect().top, line?.top ?? from.bottom)
      const height = line?.height ?? 0
      const left = line?.left ?? from.left
      const width = line?.width ?? from.width
      const sideLeft = Math.max(0, left - from.left) * e
      const sideRight = Math.max(0, from.right - left - width) * e
      element.style.transform = `translateY(${(top - from.top) * e}px)`
      element.style.clipPath =
        `inset(0 ${sideRight}px ${Math.max(0, from.height - height) * e}px ${sideLeft}px round 14px)`
      element.style.opacity = String(1 - Math.max(0, (p - 0.4) / 0.6))
      if (p < 1) frame.current = requestAnimationFrame(tick)
      else leave.current.onGone()
    }
    tick(performance.now())
    frame.current ||= requestAnimationFrame(tick)
  }, [drawer, item.id, open, reduce, running])

  useLayoutEffect(() => {
    const element = panel.current
    if (closing.current) return
    if (element === null || typeof element.animate !== 'function') {
      if (!open) onGone()
      return
    }
    if (progress.current.length === 0) {
      const options = { duration: reduce ? 100 : drawer ? 200 : 240, easing: EASE, fill: 'both' as const }
      // Opaque while it travels, so that its text never lies legibly over the transcript's.
      const from = reduce ? { opacity: 0 } : { transform: 'translateY(100%)', opacity: 1 }
      const to = reduce ? { opacity: 1 } : { transform: 'translateY(0)', opacity: 1 }
      progress.current = [element.animate([from, to], options)]
      if (scrim.current) progress.current.push(scrim.current.animate([{ opacity: 0 }, { opacity: 1 }], options))
    }
    // One timeline run forwards or back, so a tap midway reverses from where it is.
    for (const animation of progress.current) {
      // Not the setter: on a running animation it dropped the panel for two frames on the phone.
      animation.updatePlaybackRate(open ? 1 : -1)
      animation.play()
    }
    progress.current[0]!.onfinish = () => { if (!open) onGone() }
  }, [drawer, onGone, open, reduce])

  // Live: new steps are followed while the reader is at the end.
  const work = workParts(item)
  useEffect(() => {
    const view = list.current
    if (running && view && view.scrollHeight - view.clientHeight - view.scrollTop < 120) {
      view.scrollTo({ top: view.scrollHeight, behavior: reduce ? 'auto' : 'smooth' })
    }
  }, [reduce, running, work.length])

  return (
    <RowContext value={rows}>
      <div
        className={drawer ? 'xolo-panel-layer' : 'xolo-panel-layer xolo-inset-bottom'}
        style={{ bottom: drawer ? footing.current : inset }}
      >
        {!drawer && <div ref={scrim} className="xolo-scrim" onClick={onClose} />}
        <div
          ref={panel}
          role="dialog"
          aria-label="Steps"
          className={drawer ? 'xolo-panel xolo-drawer' : 'xolo-panel'}
        >
          <div className="flex items-center justify-between gap-2 py-1 pl-5 pr-2">
            <p className="text-small font-semibold text-primary-text">{running ? 'Steps' : lineText(item)}</p>
            <button
              type="button"
              aria-label="Close steps"
              onClick={onClose}
              className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-tertiary"
            >
              <Glyph name="chevronDown" />
            </button>
          </div>
          <div ref={list} className="xolo-panel-list">
            {work.length === 0 && <p className="text-small text-tertiary">No steps yet.</p>}
            {work.map(part => <WorkPart key={part.id} part={part} />)}
          </div>
        </div>
      </div>
    </RowContext>
  )
}
