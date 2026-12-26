import { useContext, useEffect, useState, type ReactNode } from 'react'
import type { IconPathName } from '../../design/icon-paths'
import type { ToolKind, ToolPart as Part } from '../model'
import { Glyph, Spinner } from './glyph'
import { RowContext, useOpen } from './row-state'
import { argumentsText, diffLines, formatDuration, isFromHistory, outputView, rowText, type DiffLine } from './tool-view'

const GLYPHS: Readonly<Record<ToolKind, IconPathName>> = {
  read: 'file',
  search: 'search',
  edit: 'pencil',
  write: 'fileText',
  run: 'terminal',
  web: 'globe',
  delegate: 'split',
  other: 'wrench'
}

const BLOCK = 'm-0 max-w-full overflow-x-auto rounded-chip bg-code-surface px-3 py-2.5 font-mono text-code text-primary-text'
const ACTION =
  'inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-3 text-small font-medium text-link pointer-coarse:min-h-11'

/** Whole seconds since `startedAt`, ticking each second while the call runs. */
function useElapsed(startedAt: number | undefined, running: boolean): number | undefined {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running || startedAt === undefined) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [running, startedAt])
  return running && startedAt !== undefined ? Math.max(0, (now - startedAt) / 1000) : undefined
}

/** A block that scrolls sideways, reachable with the keyboard and named for it. */
function Block({ label, className = BLOCK, children }: { label: string; className?: string; children: ReactNode }) {
  return <pre role="region" aria-label={label} tabIndex={0} className={className}>{children}</pre>
}

const DIFF_SIGN = { added: '+', removed: '−', context: '', note: '' } as const
const DIFF_ROW: Readonly<Record<DiffLine['kind'], string>> = {
  added: 'bg-diff-added',
  removed: 'bg-diff-removed',
  context: '',
  note: 'text-tertiary'
}
const DIFF_SIGN_INK = { added: 'text-diff-added-text', removed: 'text-diff-removed-text', context: '', note: '' } as const

function Diff({ diff }: { diff: string }) {
  return (
    <Block label="Changes" className={`${BLOCK} px-0`}>
      <span className="block w-max min-w-full">
        {diffLines(diff).map((line, index) => (
          <span key={index} className={`flex ${DIFF_ROW[line.kind]}`}>
            <span className={`w-[22px] shrink-0 select-none text-center ${DIFF_SIGN_INK[line.kind]}`}>
              {DIFF_SIGN[line.kind]}
            </span>
            <span className="pr-3">{line.text || ' '}</span>
          </span>
        ))}
      </span>
    </Block>
  )
}

function Output({ part, output }: { part: Part; output: string }) {
  const { copy } = useContext(RowContext)
  const [showAll, toggleShowAll] = useOpen(`all:${part.id}`)
  const [copyFailed, setCopyFailed] = useState(false)
  const view = outputView(output, showAll)
  return (
    <>
      <Block label="Output">
        <span className={view.cut ? 'xolo-output-fade block' : 'block'}>{view.text}</span>
      </Block>
      {view.capped && (
        <p className="text-caption text-tertiary">
          Showing the first 2,000 of {view.total.toLocaleString('en-US')} lines. Copy takes all of them.
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        {view.cut && (
          <button type="button" className={ACTION} onClick={toggleShowAll}>
            Show all {view.total.toLocaleString('en-US')} lines
          </button>
        )}
        <button
          type="button"
          className={ACTION}
          onClick={() => {
            setCopyFailed(false)
            copy(output).catch(() => setCopyFailed(true))
          }}
        >
          <Glyph name="copy" size={14} />
          {copyFailed ? 'Copy failed. Try again' : 'Copy'}
        </button>
      </div>
    </>
  )
}

function Opened({ part }: { part: Part }) {
  const args = argumentsText(part)
  return (
    <div className="flex flex-col gap-1.5 self-stretch pb-1.5 pl-3 pt-1.5">
      {args !== undefined && <Block label="Arguments">{args}</Block>}
      {part.diff !== undefined && <Diff diff={part.diff} />}
      {part.output !== undefined && <Output part={part} output={part.output} />}
      {part.output === undefined && isFromHistory(part) && (
        <p className="text-caption text-tertiary">Output isn&apos;t kept in the session&apos;s history</p>
      )}
    </div>
  )
}

export function ToolPart({ part }: { part: Part }) {
  const [open, toggle] = useOpen(`row:${part.id}`)
  const running = part.state === 'running'
  const elapsed = useElapsed(part.startedAt, running)
  return (
    <div className="flex flex-col items-start">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex max-w-full cursor-pointer items-center gap-2 rounded-chip border-0 bg-tool px-[10px] py-1.5 text-left text-small text-secondary"
      >
        {running ? <Spinner /> : (
          <Glyph name={GLYPHS[part.toolKind]} className={part.state === 'failed' ? 'text-danger' : 'text-link'} />
        )}
        <span className="min-w-0">
          {rowText(part)}{elapsed === undefined ? '' : ` · ${formatDuration(elapsed)}`}
        </span>
        {open && <Glyph name="chevronDown" size={14} className="text-tertiary" />}
      </button>
      {open && <Opened part={part} />}
    </div>
  )
}
