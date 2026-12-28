// THROWAWAY (#193): a turn while the activity bar holds its steps: reply text and failed steps
// only, then one quiet line that opens the rest.
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { lineText, workParts } from '../../feel/steps'
import type { TurnItem, TurnPart } from '../model'
import { Collapse } from './collapse'
import { FailedBanner } from './failed-banner'
import { FeelContext } from './feel-context'
import { Glyph } from './glyph'
import { ReasoningPart } from './reasoning-part'
import { useOpen } from './row-state'
import { TextPart } from './text-part'
import { ToolPart } from './tool-part'

const failed = (part: TurnPart) => part.kind === 'tool' && part.state === 'failed'

export function WorkPart({ part }: { part: TurnPart }) {
  if (part.kind === 'reasoning') return <ReasoningPart part={part} />
  if (part.kind === 'tool') return <ToolPart part={part} />
  return null
}

const RAIL = 'ml-[7px] flex flex-col items-start gap-1.5 border-l-2 border-quiet pl-3'

export function TurnWork({ item }: { item: TurnItem }) {
  const { steps, memory, reduce, bar, panel, togglePanel, lineShown } = useContext(FeelContext)
  const [unfolded, toggleFold] = useOpen(`fold:${item.id}`)
  const running = item.state === 'running'
  if (running) memory.ran.add(item.id)
  const line = running ? undefined : lineText(item)
  // The end transition plays once, for a turn seen running here.
  const [ended, setEnded] = useState(false)
  const fresh = !running && memory.ran.has(item.id) && !memory.settled.has(item.id)
  if (fresh && !ended) setEnded(true)
  const button = useRef<HTMLButtonElement>(null)
  const sheet = steps === 'sheet'
  const open = sheet ? panel === item.id : unfolded

  useLayoutEffect(() => {
    if (running || !memory.ran.has(item.id) || memory.settled.has(item.id)) return
    memory.settled.add(item.id)
    const element = button.current
    const view = element?.closest('.xolo-transcript')
    if (!element || !view || steps !== 'settle' || typeof element.animate !== 'function') {
      lineShown()
      return
    }
    // The bar becomes this line: it starts where the bar was and travels to its place.
    const box = element.getBoundingClientRect()
    const travel = view.getBoundingClientRect().bottom - bar + 4 - box.top
    const row = element.closest<HTMLElement>('[data-index]')
    if (row) row.style.zIndex = '2'
    const card = {
      backgroundColor: 'var(--xolo-color-surface-raised)',
      borderColor: 'var(--xolo-color-border-subtle)'
    }
    const bare = { backgroundColor: 'transparent', borderColor: 'transparent' }
    const animation = reduce
      ? element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100 })
      : element.animate(
          [
            { transform: `translateY(${travel}px)`, width: '100%', ...card },
            { transform: 'translateY(0)', width: '100%', ...bare }
          ],
          { duration: 260, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
        )
    animation.onfinish = () => { if (row) row.style.zIndex = '' }
    lineShown()
  }, [bar, item.id, lineShown, memory, reduce, running, steps])

  const inFold = workParts(item).filter(part => !failed(part))
  const shown = item.parts.filter(part => failed(part) || (part.kind === 'text' && part.text !== ''))
  return (
    <div className="flex flex-col gap-(--xolo-transcript-gap)">
      {line !== undefined && (
        <div className="flex flex-col items-stretch">
          <Collapse open appear={ended && steps === 'fold'} instant={steps !== 'fold'}>
            <button
              ref={button}
              type="button"
              data-turn-line={item.id}
              aria-expanded={open}
              onClick={sheet ? () => togglePanel(item.id) : toggleFold}
              className="flex cursor-pointer items-center gap-2 rounded-chip border border-solid border-transparent bg-transparent px-0 py-1 text-small text-tertiary pointer-coarse:min-h-11"
            >
              <Glyph name="step" className="text-link" />
              {line}
              <span className={open && !sheet ? 'xolo-chevron xolo-chevron-open' : 'xolo-chevron'}>
                <Glyph name="chevronRight" size={14} />
              </span>
            </button>
          </Collapse>
          {!sheet && (
            <Collapse open={unfolded}>
              <div className={`${RAIL} mt-1.5`}>
                {inFold.map(part => <WorkPart key={part.id} part={part} />)}
              </div>
            </Collapse>
          )}
        </div>
      )}
      {shown.map(part => part.kind === 'text'
        ? <div key={part.id} data-press><TextPart part={part} /></div>
        : <div key={part.id} className="flex flex-col items-start"><WorkPart part={part} /></div>)}
      {item.state === 'failed' && <FailedBanner error={item.error} />}
    </div>
  )
}

/** Whether the turn draws anything while its steps are held by the bar. */
export function hasBarContent(item: TurnItem): boolean {
  if (item.state === 'failed') return true
  if (item.state !== 'running' && workParts(item).length > 0) return true
  return item.parts.some(part => failed(part) || (part.kind === 'text' && part.text !== ''))
}
