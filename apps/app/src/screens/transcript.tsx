// Spike #3 prototype: the transcript's native half. It hands the items and the current theme, as
// CSS variables, to the DOM component; a theme change re-renders it with the new values.
import { useMemo } from 'react'
import { Platform } from 'react-native'
import { cssVariables } from '../design/css-variables'
import { useTheme } from '../design/theme'
import type { TranscriptItem } from '../state/transcript'
import { demoExtras } from '../prototype/demo'
import TranscriptDom, { type TranscriptDomItem } from './transcript/transcript-dom'

const STATUS: Record<NonNullable<Extract<TranscriptItem, { kind: 'message' }>['status']>, string> = {
  streaming: 'Replying…',
  sending: 'Sending…',
  failed: 'Not sent.'
}

export function Transcript({ items }: { items: readonly TranscriptItem[] }) {
  const theme = useTheme()
  // The WebView's root font size carries the system text size on iOS, where WKWebView ignores it.
  // Android's WebView applies the system font scale itself (textZoom), so scaling here would double it.
  const vars = useMemo(() => ({
    ...cssVariables(theme),
    '--xolo-root-size': `${16 * (Platform.OS === 'ios' ? theme.fontScale : 1)}px`
  }), [theme])
  const domItems = useMemo(() => demoExtras(items.map((item): TranscriptDomItem => item.kind === 'notice'
    ? { id: item.id, kind: 'notice', text: item.text }
    : {
        id: item.id,
        kind: 'message',
        role: item.role,
        text: item.text,
        streaming: item.status === 'streaming',
        ...(item.status ? { status: STATUS[item.status] } : {})
      })), [items])
  return (
    <TranscriptDom
      items={domItems}
      vars={vars}
      scheme={theme.scheme}
      native={Platform.OS !== 'web'}
      dom={{ style: { flex: 1, backgroundColor: theme.colors.canvas } }}
    />
  )
}
