// Spike #3 prototype: the transcript's native half. It hands the items and the current theme, as
// CSS variables, to the DOM component; a theme change re-renders it with the new values.
import { useMemo } from 'react'
import { Platform } from 'react-native'
import { cssVariables } from '../design/css-variables'
import { useTheme } from '../design/theme'
import type { TranscriptItem } from '../state/transcript'
import TranscriptDom, { type TranscriptDomItem } from './transcript/transcript-dom'

const STATUS: Record<NonNullable<Extract<TranscriptItem, { kind: 'message' }>['status']>, string> = {
  streaming: 'Replying…',
  sending: 'Sending…',
  failed: 'Not sent.'
}

export function Transcript({ items }: { items: readonly TranscriptItem[] }) {
  const theme = useTheme()
  const vars = useMemo(() => cssVariables(theme), [theme])
  const domItems = useMemo(() => items.map((item): TranscriptDomItem => item.kind === 'notice'
    ? { id: item.id, kind: 'notice', text: item.text }
    : {
        id: item.id,
        kind: 'message',
        role: item.role,
        text: item.text,
        streaming: item.status === 'streaming',
        ...(item.status ? { status: STATUS[item.status] } : {})
      }), [items])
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
