import * as Clipboard from 'expo-clipboard'
import type { DOMProps } from 'expo/dom'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { useTheme } from '../design'
import { cssVariables } from '../design/css-variables'
import type { SessionState } from '../state/session'
import { announce } from './announce'
import type { TranscriptHost } from './dom/host'
import TranscriptDom from './dom/transcript-dom'
import { createFeedBatcher, type TranscriptFeed } from './feed'
import { openLink } from './open-link'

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
  showMessageActions: noop,
  retry: async () => ({ ok: false, message: 'Retry is unavailable.' }),
  edit: async () => ({ ok: false, message: 'Editing is unavailable.' }),
  announce
} satisfies Omit<TranscriptHost, 'requestReset'>

const dom: DOMProps = {
  // SDK 58's default DOM WebView does not expose a navigation decision callback.
  useExpoDOMWebView: false,
  style: StyleSheet.create({ webview: { flex: 1, minHeight: 0 } }).webview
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
    <TranscriptDom
      feed={feed}
      vars={vars}
      scheme={theme.scheme}
      native={native}
      connected={connected}
      requestReset={requestReset}
      {...hostActions}
      dom={dom}
    />
  )
})
