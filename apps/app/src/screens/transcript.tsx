// Design 0002 §7.6: the transcript as plain text. Its interface is narrow on purpose (messages in,
// nothing out), so Phase 1 can replace this body with the rich-content view without touching the
// session screen.
import { StyleSheet, Text, View } from 'react-native'
import { Notice, useStyles, type Theme } from '../design'
import type { TranscriptItem } from '../state/transcript'

const STATUS: Record<NonNullable<Extract<TranscriptItem, { kind: 'message' }>['status']>, string> = {
  streaming: 'Replying…',
  sending: 'Sending…',
  failed: 'Not sent.'
}

export function Transcript({ items }: { items: readonly TranscriptItem[] }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.transcript}>
      {items.map(item => item.kind === 'notice'
        ? <Notice key={item.id}>{item.text}</Notice>
        : (
          <View key={item.id} style={styles.message}>
            <Text style={styles.role}>{item.role === 'user' ? 'You' : 'Agent'}</Text>
            {item.text !== '' && <Text selectable style={styles.text}>{item.text}</Text>}
            {item.status && <Text style={styles.status}>{STATUS[item.status]}</Text>}
          </View>
        ))}
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  transcript: { gap: t.desktop ? t.space.desktopTranscriptBlockGap : t.space.transcriptBlockGap },
  message: { gap: t.space.xs },
  role: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  text: { ...t.type.body, color: t.colors.textPrimary },
  status: { ...t.type.caption, color: t.colors.textTertiary }
})
