import * as Clipboard from 'expo-clipboard'
import type { DOMProps } from 'expo/dom'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { useTheme } from '../design'
import { cssVariables } from '../design/css-variables'
import type { SessionState } from '../state/session'
import { announce } from './announce'
import type { TranscriptHost } from './dom/host'
import TranscriptDom from './dom/transcript-dom'
import { createFeedBatcher, type TranscriptFeed } from './feed'
import { isMessage, messageText, type Message } from './message-actions'
import { MessageSheet } from './message-sheet'
import type { ItemId } from './model'
import { openLink } from './open-link'
import { useMessageLift } from './use-message-lift'

interface TranscriptProps {
  session: {
    subscribe(listener: () => void): () => void
    getState(): SessionState
  }
  connected: boolean
}

const noop = async () => {}
const copy: TranscriptHost['copy'] = async text => {
  // Callbacks from the WebView are untrusted runtime input.
  if (typeof text !== 'string') return
  if (Platform.OS === 'web') await navigator.clipboard.writeText(text)
  else await Clipboard.setStringAsync(text)
}

const hostActions = {
  loadEarlier: noop,
  openLink,
  copy,
  loadHostFile: async () => ({ ok: false, reason: 'unsupported' }),
  handOffFile: noop,
  openViewer: noop,
  retry: async () => ({ ok: false, message: 'Retry is unavailable.' }),
  edit: async () => ({ ok: false, message: 'Editing is unavailable.' }),
  announce
} satisfies Omit<TranscriptHost, 'requestReset' | 'showMessageActions' | 'messageLifted'>

const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 } })

const dom: DOMProps = {
  // SDK 58's default DOM WebView does not expose a navigation decision callback.
  useExpoDOMWebView: false,
  style: styles.fill
}

export const Transcript = memo(function SessionTranscript({ session, connected }: TranscriptProps) {
  const theme = useTheme()
  const native = Platform.OS !== 'web'
  // Android WebView applies the system text scale through textZoom. WKWebView needs the root size.
  const vars = useMemo(() => ({
    ...cssVariables(theme),
    '--xolo-transcript-root-size': `${16 * (Platform.OS === 'ios' ? theme.fontScale : 1)}px`
  }), [theme])
  const [feed, setFeed] = useState<TranscriptFeed>()
  const reset = useRef<() => void>(null)
  const requestReset = useCallback(async () => { reset.current?.() }, [])
  const [sheet, setSheet] = useState<{ message: Message; problem?: string }>()
  const messageOf = useCallback((id: unknown): Message | undefined => {
    const item = session.getState().transcript.items.find(candidate => candidate.id === id)
    return item !== undefined && isMessage(item) && messageText(item) !== '' ? item : undefined
  }, [session])
  // The id comes from the WebView: it opens a sheet only for a message the session holds.
  const showMessageActions = useCallback(async (id: ItemId) => {
    const message = messageOf(id)
    if (message !== undefined) setSheet({ message })
  }, [messageOf])
  const copyMessage = useCallback((shown: Message) => {
    setSheet(undefined)
    // A reply may have grown since the sheet opened.
    copy(messageText(messageOf(shown.id) ?? shown))
      .catch(() => setSheet({ message: shown, problem: 'Copy failed. Try again.' }))
  }, [messageOf])
  const lifted = useMessageLift(sheet?.message)

  useEffect(() => {
    let frame: number | undefined
    const batcher = createFeedBatcher({
      schedule(callback) {
        frame = requestAnimationFrame(() => {
          frame = undefined
          callback()
        })
      },
      emit: setFeed
    })
    reset.current = batcher.reset
    const update = () => batcher.update(session.getState().transcript.items)
    const unsubscribe = session.subscribe(update)
    update()
    return () => {
      unsubscribe()
      if (frame !== undefined) cancelAnimationFrame(frame)
      reset.current = null
    }
  }, [session])

  if (feed === undefined) return null
  return (
    <>
      {/* Measured, to place the sheet's hole over the message the document draws. */}
      <View ref={lifted.view} collapsable={false} onLayout={lifted.measure} style={styles.fill}>
        <TranscriptDom
          feed={feed}
          vars={vars}
          scheme={theme.scheme}
          native={native}
          connected={connected}
          requestReset={requestReset}
          showMessageActions={showMessageActions}
          lift={lifted.lift}
          messageLifted={lifted.messageLifted}
          {...hostActions}
          dom={dom}
        />
      </View>
      <MessageSheet
        message={sheet?.message}
        spotlight={lifted.spotlight}
        onPanelPlaced={lifted.placePanel}
        problem={sheet?.problem}
        onCopy={copyMessage}
        onClose={() => setSheet(undefined)}
      />
    </>
  )
})
