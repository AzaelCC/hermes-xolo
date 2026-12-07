'use dom'
// Spike #22 item 5: the transcript as an Expo DOM component. On web and Electron it is plain React
// DOM; on iOS and Android it runs in one WebView for the whole list. Libraries are the ones Hermes
// Desktop uses: streamdown (+ KaTeX math, Shiki code), pele for Mermaid, TanStack Virtual for the
// list, and a sandboxed iframe for ::preview. Throwaway code.
import 'katex/dist/katex.min.css'
import './katex-fonts.generated.css'
import 'streamdown/styles.css'
import './transcript.css'
import { createMathPlugin } from '@streamdown/math'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { DOMProps } from 'expo/dom'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Streamdown, type CustomRendererProps, type PluginConfig } from 'streamdown'
import type { RichMessage } from './fixture'

type Props = {
  messages: RichMessage[]
  previews: Record<string, string>
  report: (line: string) => Promise<void>
  dom?: DOMProps
}

type Segment = { kind: 'md'; text: string } | { kind: 'preview'; file: string }
const DIRECTIVE = /^::preview\{file="([^"]+)"[^}]*\}\s*$/

/** Splits ::preview directives (alone on their line, outside code fences) from the Markdown. */
function segments(text: string): Segment[] {
  const out: Segment[] = []
  let md: string[] = []
  let inFence = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    const m = !inFence && DIRECTIVE.exec(line)
    if (m) {
      if (md.length) out.push({ kind: 'md', text: md.join('\n') })
      md = []
      out.push({ kind: 'preview', file: m[1]! })
    } else md.push(line)
  }
  if (md.length) out.push({ kind: 'md', text: md.join('\n') })
  return out
}

function Mermaid({ code, isIncomplete }: CustomRendererProps) {
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (isIncomplete) return
    let live = true
    import('pele/lazy')
      .then(pele => pele.renderAsync(code))
      .then(
        r => live && setSvg(r.svg),
        e => live && setError(String(e))
      )
    return () => {
      live = false
    }
  }, [code, isIncomplete])
  if (error) return <pre className="mermaid-error">{error}</pre>
  return <div className="mermaid" data-rendered={svg ? '1' : '0'} dangerouslySetInnerHTML={{ __html: svg }} />
}

/** ::preview card: opaque-origin iframe (scripts, no same-origin); height posted up by an injected script. */
function PreviewFrame({ file, html }: { file: string; html: string | undefined }) {
  const token = useMemo(() => Math.random().toString(36).slice(2), [])
  const [height, setHeight] = useState(120)
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; token?: string; height?: number }
      if (d?.type === 'xolo-preview-size' && d.token === token && typeof d.height === 'number')
        setHeight(Math.min(1200, Math.max(60, Math.ceil(d.height))))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [token])
  if (html === undefined) return <div className="preview-missing">{file} could not be loaded</div>
  const doc = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style>${html}
<script>(()=>{const post=()=>parent.postMessage({type:'xolo-preview-size',token:${JSON.stringify(token)},height:document.documentElement.scrollHeight},'*');new ResizeObserver(post).observe(document.documentElement);post()})()</script>`
  return <iframe className="preview" title={file} sandbox="allow-scripts" srcDoc={doc} style={{ height }} />
}

const Message = memo(function Message({ m, plugins, previews }: { m: RichMessage; plugins: PluginConfig; previews: Record<string, string> }) {
  const parts = useMemo(() => segments(m.text), [m.text])
  return (
    <div className={`msg ${m.role}`}>
      {parts.map((p, i) =>
        p.kind === 'md' ? (
          <Streamdown key={i} mode="static" plugins={plugins}>
            {p.text}
          </Streamdown>
        ) : (
          <PreviewFrame key={i} file={p.file} html={previews[p.file]} />
        )
      )}
    </div>
  )
})

const inlineMath = createMathPlugin({ singleDollarTextMath: true })

const nextFrame = () => new Promise<number>(r => requestAnimationFrame(r))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export default function Transcript({ messages, previews, report }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  // @streamdown/code pulls in all of Shiki: load it after first paint, as Hermes Desktop does.
  const [code, setCode] = useState<PluginConfig['code']>()
  useEffect(() => {
    void import('@streamdown/code').then(m => setCode(() => m.code))
  }, [])
  // Hermes Desktop also turns on $...$ inline math.
  const plugins = useMemo<PluginConfig>(
    () => ({ math: inlineMath, renderers: [{ language: 'mermaid', component: Mermaid }], ...(code ? { code } : {}) }),
    [code]
  )

  const list = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 120,
    overscan: 4
  })

  useEffect(() => {
    const log = (line: string) => void report(line)
    let cancelled = false
    void (async () => {
      const el = scroller.current!
      const ua = navigator.userAgent
      log(`RICH: ${messages.length} messages; list @tanstack/react-virtual; ${ua.slice(0, 120)}`)
      // 1. The showcase message (index 1) renders every kind of content.
      const deadline = Date.now() + 15_000
      let checks: Record<string, boolean> = {}
      while (Date.now() < deadline && !cancelled) {
        const show = el.querySelector('[data-index="1"]')
        checks = {
          markdownTable: !!show?.querySelector('table'),
          // Rendered, not just marked up: lines are blocks and tokens differ in color.
          codeLines: [...(show?.querySelectorAll('[data-streamdown="code-block-body"] code > span') ?? [])].filter(s => getComputedStyle(s).display === 'block').length >= 4,
          codeColors: new Set([...(show?.querySelectorAll('[data-streamdown="code-block-body"] code > span > span') ?? [])].map(s => getComputedStyle(s).color)).size >= 3,
          inlineMath: !!show?.querySelector('p .katex') && !show?.textContent?.includes('$e^'),
          katexDisplay: !!show?.querySelector('.katex-display'),
          katexFont: [...document.fonts].some(f => f.family.replace(/"/g, '') === 'KaTeX_Main' && f.status === 'loaded'),
          mermaidSvg: !!show?.querySelector('.mermaid[data-rendered="1"] svg'),
          previewFrame: !!show?.querySelector('iframe.preview[sandbox="allow-scripts"]')
        }
        if (Object.values(checks).every(Boolean)) break
        await sleep(250)
      }
      const allOk = Object.values(checks).every(Boolean)
      log(`RICH: render checks ${JSON.stringify(checks)}`)
      // 2. Scroll top to bottom at a steady rate and time every frame.
      await sleep(500)
      el.scrollTop = 0
      for (let i = 0; i < 10; i++) await nextFrame()
      const duration = 10_000
      const gaps: number[] = []
      const stalls: string[] = []
      const t0 = await nextFrame()
      let last = t0
      for (;;) {
        const t = await nextFrame()
        gaps.push(t - last)
        if (t - last > 50) {
          const top = list.getVirtualItems().find(v => v.end > el.scrollTop)?.index
          stalls.push(`${Math.round(t - last)} ms near message ${String(top)}`)
        }
        last = t
        const p = Math.min(1, (t - t0) / duration)
        el.scrollTop = p * (el.scrollHeight - el.clientHeight)
        if (p >= 1 || cancelled) break
      }
      const sorted = [...gaps].sort((a, b) => a - b)
      const pct = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!.toFixed(1)
      const median = Number(pct(0.5))
      const janky = gaps.filter(g => g > Math.max(50, 3 * median)).length
      const fps = (gaps.length / ((last - t0) / 1000)).toFixed(0)
      // Smooth: at most 1% long frames and no single stall a user would notice.
      const smooth = janky <= gaps.length * 0.01 && sorted.at(-1)! <= 250
      if (stalls.length) log(`RICH: frames over 50 ms at ${stalls.join(', ')}`)
      log(
        `RICH: scroll ${gaps.length} frames in ${((last - t0) / 1000).toFixed(1)}s, ${fps} fps; frame ms p50 ${pct(0.5)} p95 ${pct(0.95)} p99 ${pct(0.99)} max ${sorted.at(-1)!.toFixed(0)}; long frames ${janky}; reached ${Math.round(el.scrollTop)}/${el.scrollHeight - el.clientHeight}px`
      )
      log(`RICH CONTENT: ${allOk && smooth ? 'PASS' : 'FAIL'} (render ${allOk ? 'ok' : 'missing parts'}, scroll ${smooth ? 'smooth' : 'janky'})`)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div ref={scroller} className="scroller">
      <div style={{ height: list.getTotalSize(), position: 'relative' }}>
        {list.getVirtualItems().map(v => (
          <div
            key={v.key}
            data-index={v.index}
            ref={list.measureElement}
            style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${v.start}px)` }}
          >
            <Message m={messages[v.index]!} plugins={plugins} previews={previews} />
          </div>
        ))}
      </div>
    </div>
  )
}
