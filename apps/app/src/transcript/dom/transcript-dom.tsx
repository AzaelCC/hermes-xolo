'use dom'

import 'katex/dist/katex.min.css'
import './transcript.css'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { DOMProps } from 'expo/dom'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CssVariables } from '../../design/css-variables'
import { space } from '../../design/tokens'
import type { TranscriptFeed } from '../feed'
import type { Covered } from '../keyboard-room'
import type { TranscriptHost } from './host'
import { JumpToLatest } from './jump-to-latest'
import { messageBox } from './message-box'
import { MessageActionsContext } from './message'
import { pageScroll, scrollsVertically } from './page-keys'
import { createReplyCache } from './reply-cache'
import { ReplyContext } from './reply-markdown'
import { createOpenStore, RowContext } from './row-state'
import { TranscriptRow } from './transcript-row'
import { hasTurnContent } from './turn-item'
import { useFeed } from './use-feed'
import { useFirstPaint } from './use-first-paint'
import { useFollow } from './use-follow'
import { useHover } from './use-hover'
import { useMessageBox } from './use-message-box'
import { useLongPress } from './use-long-press'
import { useReplyAnnouncement } from './use-reply-announcement'
import { useRoom } from './use-room'

// Expo marshals only top-level callbacks. The host methods themselves are the action props.
export interface TranscriptDomProps extends TranscriptHost {
  feed: TranscriptFeed
  vars: CssVariables
  scheme: 'light' | 'dark'
  native: boolean
  connected: boolean
  /** The message an open sheet is about (§7.1). */
  lifted?: string
  /** px to keep free under the last line, for the activity bar lying over it. */
  endRoom: number
  /** The padding a keyboard over the view calls for; absent where the view is resized for it. */
  covered?: Covered
  dom?: DOMProps
}

const estimateRow = () => 64

export default function TranscriptDom({
  feed, vars = {}, scheme, native, requestReset, firstPaint, copy, openLink, announce, showMessageActions,
  lifted, messageLifted, endRoom, covered, keyboardRoom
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
  const { items: receivedItems, seq } = useFeed(feed, requestReset)
  const items = useMemo(
    () => receivedItems.filter(item => item.kind !== 'turn' || hasTurnContent(item)),
    [receivedItems]
  )
  const getScrollElement = useCallback(() => scroller.current, [])
  const getItemKey = useCallback((index: number) => items[index]!.id, [items])
  const gap = native ? space.transcriptBlockGap : space.desktopTranscriptBlockGap
  const list = useVirtualizer({
    count: items.length,
    getScrollElement,
    estimateSize: estimateRow,
    getItemKey,
    gap,
    // The list keeps the reader's rows still when the padding above them changes.
    paddingStart: space.lg + (covered?.top ?? 0),
    paddingEnd: space.lg + (covered?.bottom ?? 0),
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
  const room = useRef<HTMLDivElement>(null)
  const { away, jump, interrupt, following, handlers } = useFollow(
    scroller, list, items, openStore, longPress.scrolled, lifted !== undefined, room)
  useMessageBox(scroller, lifted, messageLifted)
  const roomScrolled = useRoom(scroller, list, following, covered, endRoom, keyboardRoom)
  useFirstPaint(seq > 0 && (items.length === 0 || list.getVirtualItems().length > 0), firstPaint)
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
    '--xolo-transcript-gutter': `${space.transcriptGutter}px`,
    '--xolo-end-room': `${endRoom}px`
  } as CSSProperties

  return (
    <RowContext value={rows}>
      <div
        ref={scroller}
        role="log"
        aria-label="Conversation"
        aria-live="off"
        className={`xolo-transcript ${scheme === 'dark' ? 'dark' : ''}`}
        style={style}
        {...handlers}
        {...longPress.handlers}
        onScroll={() => {
          handlers.onScroll()
          roomScrolled()
        }}
        onTouchEnd={event => {
          longPress.touchEnd(event)
          handlers.onTouchEnd(event)
        }}
      >
        <div className="xolo-transcript-column">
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
        </div>
        <div ref={room} aria-hidden="true" className="xolo-end-room" />
        {away && lifted === undefined && (
          <JumpToLatest onPress={jump} above={(covered?.bottom ?? 0) + endRoom} />
        )}
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement && <p key={announcement.seq}>{announcement.text}</p>}
      </div>
    </RowContext>
  )
}
