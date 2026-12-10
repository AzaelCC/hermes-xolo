'use dom'
// Spike #3 prototype (second run): the transcript as an Expo DOM component (ADR 0005), styled with Tailwind
// classes that read Xolo's tokens. The native side passes the tokens in as CSS variables, so a
// system theme or text-size change re-renders it with new values; nothing here hard-codes a colour.
import 'streamdown/styles.css'
import './transcript.css'
import type { DOMProps } from 'expo/dom'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Streamdown, type PluginConfig } from 'streamdown'

export interface TranscriptDomItem {
  id: string
  /** tool, approval and status are the second run's prototype rows (PRD R29, R34, R40). */
  kind: 'message' | 'notice' | 'tool' | 'approval' | 'status'
  role?: 'user' | 'assistant'
  text: string
  status?: string
  streaming?: boolean
  icon?: ToolIcon
  /** An approval's command. */
  command?: string
}

type ToolIcon = 'file' | 'terminal' | 'search' | 'pencil'

const TOOL_PATHS: Record<ToolIcon, string> = {
  file: 'M6 2.5h7.5l4.5 4.5v14.5H6zM13.5 2.5V7H18',
  terminal: 'M4 6l5 6-5 6M12 18h8',
  search: 'M15.5 15.5L20 20M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0z',
  pencil: 'M15.5 4l4.5 4.5L9 19.5H4.5V15z'
}

function fretPath(units: number): string {
  let d = ''
  for (let i = 0; i < units; i++) {
    const x = i * 16
    d += `M${x} 9.5H${x + 16}M${x + 3} 9.5V7H${x + 5}V4.5H${x + 7}V1.5H${x + 15}V7H${x + 10.5}V4.5`
  }
  return d
}

/** Consecutive tool rows sit together, 6 px apart, as one group in the turn. */
function group(items: TranscriptDomItem[]): Array<TranscriptDomItem | TranscriptDomItem[]> {
  const out: Array<TranscriptDomItem | TranscriptDomItem[]> = []
  for (const item of items) {
    const last = out[out.length - 1]
    if (item.kind === 'tool' && Array.isArray(last)) last.push(item)
    else out.push(item.kind === 'tool' ? [item] : item)
  }
  return out
}

function ToolRow({ item }: { item: TranscriptDomItem }) {
  return (
    <div className="inline-flex items-center gap-2 self-start rounded-chip bg-tool px-2.5 py-1.5 text-small text-secondary">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-link">
        <path d={TOOL_PATHS[item.icon ?? 'terminal']} />
      </svg>
      <span>{item.text}</span>
    </div>
  )
}

function ApprovalCard({ item }: { item: TranscriptDomItem }) {
  return (
    <section aria-label={item.text} className="flex max-w-[520px] flex-col gap-2 rounded-card border border-hairline bg-raised p-3.5">
      <h3 className="text-small font-semibold">{item.text}</h3>
      <pre className="overflow-x-auto rounded-md bg-canvas px-2.5 py-2 font-mono text-[0.8125rem] leading-[1.4] text-secondary">{item.command}</pre>
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" className="xolo-pill xolo-pill-quiet">Deny</button>
        <button type="button" className="xolo-pill xolo-pill-primary">Allow once</button>
      </div>
    </section>
  )
}

interface Props {
  items: TranscriptDomItem[]
  vars: Record<string, string>
  scheme: 'light' | 'dark'
  /** True in the native WebView, where this component owns the whole document. */
  native: boolean
  dom?: DOMProps
}

export default function TranscriptDom({ items, vars, scheme, native }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const [code, setCode] = useState<PluginConfig['code']>()

  // Shiki is large: load it after first paint, as Hermes Desktop does.
  useEffect(() => {
    void import('@streamdown/code').then(module => setCode(() => module.code))
  }, [])

  // In the WebView the root font size carries the system text size (rem-based scale).
  useEffect(() => {
    if (!native) return
    document.documentElement.style.fontSize = vars['--xolo-root-size'] ?? '16px'
    document.documentElement.style.setProperty('--xolo-color-canvas', vars['--xolo-color-canvas'] ?? '')
  }, [native, vars])

  useEffect(() => {
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
  }, [items])

  const plugins = useMemo<PluginConfig>(() => (code ? { code } : {}), [code])

  return (
    <div
      ref={scroller}
      className={`xolo-transcript ${native ? 'xolo-transcript-native' : ''} ${scheme === 'dark' ? 'dark' : ''} h-full w-full flex-1 overflow-y-auto bg-canvas font-sans text-body text-primary-text`}
      style={vars as CSSProperties}
      role="log"
      aria-label="Transcript"
    >
      <div className="mx-auto flex w-full flex-col gap-3 px-5 py-5" style={{ maxWidth: 'var(--xolo-reading-width)' }}>
        {group(items).map(entry => {
          if (Array.isArray(entry)) {
            return <div key={entry[0]?.id} className="flex flex-col items-start gap-1.5">{entry.map(tool => <ToolRow key={tool.id} item={tool} />)}</div>
          }
          const item = entry
          if (item.kind === 'notice') return <p key={item.id} role="status" className="text-center text-small text-secondary">{item.text}</p>
          if (item.kind === 'approval') return <ApprovalCard key={item.id} item={item} />
          if (item.kind === 'status') {
            return (
              <p key={item.id} role="status" className="flex items-center gap-2.5 text-small text-tertiary">
                <svg aria-hidden="true" width="48" height="11" viewBox="0 0 48 11" fill="none" stroke="var(--xolo-color-accent-fill)" strokeWidth="1.25"><path d={fretPath(3)} /></svg>
                {item.text}
              </p>
            )
          }
          return item.role === 'user'
            ? (
              <div key={item.id} className="flex flex-col items-end gap-1">
                <div className="max-w-[80%] whitespace-pre-wrap rounded-bubble bg-bubble px-3.5 py-2.5 text-body leading-[1.375]">{item.text}</div>
                {item.status && <span className="text-caption text-tertiary">{item.status}</span>}
              </div>
            )
            : (
              <article key={item.id} className="flex flex-col gap-2">
                <Streamdown
                  mode={item.streaming ? 'streaming' : 'static'}
                  isAnimating={item.streaming === true}
                  plugins={plugins}
                  className="space-y-3"
                >
                  {item.text}
                </Streamdown>
                {item.status && <span className="text-caption text-tertiary">{item.status}</span>}
              </article>
            )
        })}
      </div>
    </div>
  )
}
