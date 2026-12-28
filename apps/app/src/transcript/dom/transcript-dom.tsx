'use dom'

import 'katex/dist/katex.min.css'
import './transcript.css'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { DOMProps } from 'expo/dom'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CssVariables } from '../../design/css-variables'
import { space } from '../../design/tokens'
import type { TranscriptFeed } from '../feed'
import type { TranscriptHost } from './host'
import { JumpToLatest } from './jump-to-latest'
import { activeTurn } from '../../feel/steps'
import { createFeelMemory, FeelContext, type Feel, type Motion } from './feel-context'
import { StepsPanel } from './steps-panel'
import { hasBarContent } from './turn-work'
import { messageBox } from './message-box'
import { MessageActionsContext } from './message'
import { pageScroll, scrollsVertically } from './page-keys'
import { createReplyCache } from './reply-cache'
import { ReplyContext } from './reply-markdown'
import { createOpenStore, RowContext } from './row-state'
import { TranscriptRow } from './transcript-row'
import { hasTurnContent } from './turn-item'
import { useFeed } from './use-feed'
import { useFollow } from './use-follow'
import { useHover } from './use-hover'
import { useMessageBox } from './use-message-box'
import { useLongPress } from './use-long-press'
import { useReplyAnnouncement } from './use-reply-announcement'

// Expo marshals only top-level callbacks. The host methods themselves are the action props.
export interface TranscriptDomProps extends TranscriptHost {
  feed: TranscriptFeed
  vars: CssVariables
  scheme: 'light' | 'dark'
  native: boolean
  connected: boolean
  /** The message an open sheet is about (§7.1). */
  lifted?: string
  // THROWAWAY (#193).
  motion?: Motion
  /** The first content has painted. */
  onFirstPaint?(): Promise<void>
  /** Where a sent prompt's bubble will rest, for the native flight. */
  sent?(id: string, box: SentBox): Promise<void>
  /** The flight that has arrived. */
  landed?: string
  revealed?(id: string): Promise<void>
  /** Set by the native bar: each new `seq` toggles the running turn's steps, or closes them. */
  panelRequest?: { seq: number; close?: boolean }
  panelChanged?(open: boolean): Promise<void>
  lineShown?(): Promise<void>
  dom?: DOMProps
}

const estimateRow = () => 64
const todayMotion: Motion = { steps: 'today', send: 'today', reduce: false, bar: 0 }

export interface SentBox {
  /** The bubble from the viewport's right and bottom edges, once scrolled to the end. */
  right: number
  bottom: number
  width: number
  height: number
}

export default function TranscriptDom({
  feed, vars = {}, scheme, native, requestReset, copy, openLink, announce, showMessageActions,
  lifted, messageLifted, motion = todayMotion, onFirstPaint, sent, landed, revealed, panelRequest,
  panelChanged, lineShown
}: TranscriptDomProps) {
  const [openStore] = useState(createOpenStore)
  const rows = useMemo(() => ({ open: openStore, copy }), [openStore, copy])
  const hover = useHover()
  const scroller = useRef<HTMLDivElement>(null)
  const show = useCallback(
    (itemId: string) => showMessageActions(itemId, messageBox(scroller.current, itemId)),
    [showMessageActions]
  )
  const actions = useMemo(() => ({ hover, showMessageActions: show }), [hover, show])
  const longPress = useLongPress(show)
  const [cache] = useState(createReplyCache)
  const reply = useMemo(() => ({ cache, openLink }), [cache, openLink])
  const { items: receivedItems } = useFeed(feed, requestReset)
  const items = useMemo(
    () => receivedItems.filter(item =>
      item.kind !== 'turn' || (motion.steps === 'today' ? hasTurnContent(item) : hasBarContent(item))),
    [motion.steps, receivedItems]
  )
  const [memory] = useState(createFeelMemory)
  // The activity bar lies over the transcript's end: that much stays free while it shows.
  const inset = motion.steps !== 'today' && activeTurn(receivedItems) ? motion.bar : 0
  const column = useRef<HTMLDivElement>(null)

  // A prompt the native side is to fly in: hidden from its first draw.
  const [flown] = useState(() => new Set<string>())
  const [flying, setFlying] = useState<string>()
  // The turn that answers can arrive in the same batch as the prompt, so the prompt is not always last.
  const last = receivedItems.at(-1)
  const prompt = last?.kind === 'turn' && last.state === 'running' ? receivedItems.at(-2) : last
  const local = motion.send === 'fly' && !motion.reduce && sent !== undefined &&
    prompt?.kind === 'user' && prompt.id.startsWith('u:local:') && prompt.status !== 'failed' ? prompt.id : undefined
  if (local !== undefined && flying !== local && !flown.has(local)) {
    flown.add(local)
    setFlying(local)
  }
  if (flying !== undefined && landed === flying) setFlying(undefined)
  const sentRef = useRef(sent)
  sentRef.current = sent
  useEffect(() => {
    if (flying === undefined) return
    const timer = setTimeout(() => setFlying(undefined), 1_200)
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const view = scroller.current
        const bubble = view?.querySelector(`[data-message-id="${CSS.escape(flying)}"] [data-press="bubble"]`)
        if (!view || !bubble) return
        const outer = view.getBoundingClientRect()
        const box = bubble.getBoundingClientRect()
        const left = Math.max(0, view.scrollHeight - view.clientHeight - view.scrollTop)
        void sentRef.current?.(flying, {
          right: outer.right - box.right, bottom: outer.bottom - box.bottom + left,
          width: box.width, height: box.height
        })
      })
    })
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
    }
  }, [flying])
  const revealedRef = useRef(revealed)
  revealedRef.current = revealed
  useEffect(() => {
    if (landed === undefined) return
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => { void revealedRef.current?.(landed) }))
    return () => cancelAnimationFrame(frame)
  }, [landed])

  // One frame callback runs before the paint, so the second is the first after it.
  const hasContent = items.length > 0
  const painted = useRef(false)
  useEffect(() => {
    if (!hasContent || painted.current) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        painted.current = true
        void onFirstPaint?.()
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [hasContent, onFirstPaint])

  // The steps panel: which turn, and whether it is open or on its way out.
  const [panel, setPanel] = useState<{ turnId: string; open: boolean }>()
  const togglePanel = useCallback((turnId: string) => setPanel(current =>
    current?.turnId === turnId ? { turnId, open: !current.open } : { turnId, open: true }), [])
  const requested = useRef(panelRequest?.seq)
  useEffect(() => {
    if (!panelRequest || requested.current === panelRequest.seq) return
    requested.current = panelRequest.seq
    const running = receivedItems.findLast(item => item.kind === 'turn' && item.state === 'running')
    if (panelRequest.close) setPanel(current => current && { ...current, open: false })
    else if (running) togglePanel(running.id)
  }, [panelRequest, receivedItems, togglePanel])
  const panelOpen = panel?.open === true
  const panelChangedRef = useRef(panelChanged)
  panelChangedRef.current = panelChanged
  useEffect(() => { void panelChangedRef.current?.(panelOpen) }, [panelOpen])
  const closePanel = useCallback(() => setPanel(current => current && { ...current, open: false }), [])
  const dropPanel = useCallback(() => setPanel(undefined), [])
  const panelItem = receivedItems.find(item => item.id === panel?.turnId)
  if (panel && motion.steps === 'today') setPanel(undefined)
  const lineShownRef = useRef(lineShown)
  lineShownRef.current = lineShown
  const lineDone = useCallback(() => { void lineShownRef.current?.() }, [])
  const panelId = panelOpen ? panel!.turnId : null
  const feel = useMemo<Feel>(() => ({
    ...motion, memory, flying, panel: panelId, togglePanel, lineShown: lineDone
  }), [flying, lineDone, memory, motion, panelId, togglePanel])
  const getScrollElement = useCallback(() => scroller.current, [])
  const getItemKey = useCallback((index: number) => items[index]!.id, [items])
  const gap = native ? space.transcriptBlockGap : space.desktopTranscriptBlockGap
  const list = useVirtualizer({
    count: items.length,
    getScrollElement,
    estimateSize: estimateRow,
    getItemKey,
    gap,
    paddingStart: space.lg,
    paddingEnd: space.lg,
    overscan: 4,
    anchorTo: 'end',
    // Use keyed prepend anchoring only; `useFollow` follows growth at the end.
    scrollEndThreshold: -1
  })

  const rootSize = vars['--xolo-transcript-root-size']
  useLayoutEffect(() => {
    if (!native) return
    const html = document.documentElement
    html.classList.add('xolo-transcript-document')
    return () => html.classList.remove('xolo-transcript-document')
  }, [native])

  useLayoutEffect(() => {
    if (!native || rootSize === undefined) return
    const rootStyle = document.documentElement.style
    rootStyle.fontSize = rootSize
    return () => { rootStyle.removeProperty('font-size') }
  }, [native, rootSize])

  // Also opens the session at the bottom.
  const { away, jump, interrupt, handlers } = useFollow(
    scroller, list, items, openStore, longPress.scrolled, lifted !== undefined, motion.send !== 'today', column)
  useMessageBox(scroller, lifted, messageLifted)
  const announcement = useReplyAnnouncement(receivedItems, native, announce)

  useEffect(() => {
    if (native) return
    function handleKey(event: KeyboardEvent) {
      const view = scroller.current
      if (view !== null && pageScroll(event, view, scrollsVertically)) interrupt()
    }
    // Capture: react-native-web's text inputs stop keys from bubbling to the window.
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [interrupt, native])

  const style = {
    ...vars,
    '--xolo-transcript-gap': `${gap}px`,
    '--xolo-transcript-gutter': `${space.transcriptGutter}px`
  } as CSSProperties

  return (
    <RowContext value={rows}>
    <FeelContext value={feel}>
      <div className={`xolo-shell ${scheme === 'dark' ? 'dark' : ''}`} style={style}>
      <div
        ref={scroller}
        role="log"
        aria-label="Conversation"
        aria-live="off"
        className={`xolo-transcript ${scheme === 'dark' ? 'dark' : ''}`}
        style={style}
        {...handlers}
        {...longPress.handlers}
        onTouchEnd={event => {
          longPress.touchEnd(event)
          handlers.onTouchEnd(event)
        }}
      >
        <div ref={column} className="xolo-transcript-column">
          <div className="relative" style={{ height: list.getTotalSize() }}>
            {list.getVirtualItems().map(row => {
              const item = items[row.index]
              if (item === undefined) return null
              return (
                <div
                  key={row.key}
                  data-index={row.index}
                  ref={list.measureElement}
                  className="absolute left-0 top-0 w-full"
                  style={{ transform: `translateY(${row.start}px)` }}
                >
                  <ReplyContext value={reply}>
                    <MessageActionsContext value={actions}>
                      <TranscriptRow item={item} />
                    </MessageActionsContext>
                  </ReplyContext>
                </div>
              )
            })}
          </div>
          {motion.steps !== 'today' && (
            <div
              aria-hidden="true"
              className={motion.reduce || flying !== undefined ? '' : 'xolo-inset'}
              style={{ height: inset }}
            />
          )}
        </div>
        {motion.send === 'today'
          ? away && lifted === undefined && <JumpToLatest onPress={jump} lift={inset} />
          : <JumpToLatest onPress={jump} lift={inset} fades shown={away && lifted === undefined} />}
      </div>
      {panel && panelItem?.kind === 'turn' && (
        <StepsPanel
          item={panelItem}
          open={panel.open}
          inset={inset}
          onClose={closePanel}
          onGone={dropPanel}
        />
      )}
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement && <p key={announcement.seq}>{announcement.text}</p>}
      </div>
    </FeelContext>
    </RowContext>
  )
}
