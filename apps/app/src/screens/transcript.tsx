// Design 0002 §7.6: the transcript as plain text. Its interface is narrow on purpose (messages in,
// nothing out), so Phase 1 can replace this body with the rich-content view without touching the
// session screen.
import { StyleSheet, Text, View } from 'react-native'
import type { TranscriptItem } from '../state/transcript'
import { Notice } from './components'

const STATUS: Record<NonNullable<Extract<TranscriptItem, { kind: 'message' }>['status']>, string> = {
  streaming: 'Replying…',
  sending: 'Sending…',
  failed: 'Not sent.'
}

export function Transcript({ items }: { items: readonly TranscriptItem[] }) {
  return (
    <View style={styles.transcript}>
      {items.map(item => item.kind === 'notice'
        ? <Notice key={item.id}>{item.text}</Notice>
        : (
          <View key={item.id} style={styles.message}>
            <Text style={styles.role}>{item.role === 'user' ? 'You' : 'Agent'}</Text>
            {item.text !== '' && <Text selectable>{item.text}</Text>}
            {item.status && <Text style={styles.status}>{STATUS[item.status]}</Text>}
          </View>
        ))}
    </View>
  )
}

const styles = StyleSheet.create({
  transcript: { gap: 16 },
  message: { gap: 4 },
  role: { fontWeight: '600' },
  status: { color: '#555', fontStyle: 'italic' }
})
