'use dom'
// Spike #3 prototype: the transcript as an Expo DOM component (ADR 0005), styled with Tailwind
// classes that read Xolo's tokens. The native side passes the tokens in as CSS variables, so a
// system theme or text-size change re-renders it with new values; nothing here hard-codes a colour.
import 'streamdown/styles.css'
import './transcript.css'
import type { DOMProps } from 'expo/dom'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Streamdown, type PluginConfig } from 'streamdown'

export interface TranscriptDomItem {
  id: string
  kind: 'message' | 'notice'
  role?: 'user' | 'assistant'
  text: string
  status?: string
  streaming?: boolean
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
      <div className="mx-auto flex w-full flex-col gap-6 px-4 py-6" style={{ maxWidth: 'var(--xolo-reading-width)' }}>
        {items.map(item => item.kind === 'notice'
          ? <p key={item.id} role="status" className="text-center text-small text-secondary">{item.text}</p>
          : item.role === 'user'
            ? (
              <div key={item.id} className="flex flex-col items-end gap-1">
                <div className="max-w-[85%] whitespace-pre-wrap rounded-xl bg-subtle px-4 py-2.5">{item.text}</div>
                {item.status && <span className="text-caption text-tertiary">{item.status}</span>}
              </div>
            )
            : (
              <article key={item.id} className="flex flex-col gap-2">
                <Streamdown
                  mode={item.streaming ? 'streaming' : 'static'}
                  isAnimating={item.streaming === true}
                  plugins={plugins}
                  className="flex flex-col gap-4"
                >
                  {item.text}
                </Streamdown>
                {item.status && <span className="text-caption text-tertiary">{item.status}</span>}
              </article>
            ))}
      </div>
    </div>
  )
}
