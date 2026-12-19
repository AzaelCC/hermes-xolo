// Design 0002 §7.6 and design 0005 §6 (until #90 draws the DOM component): the transcript as plain
// text. Its interface is narrow on purpose (items in, nothing out), so Phase 1 can replace this
// body with the rich-content view without touching the session screen.
import { StyleSheet, Text, View } from 'react-native'
import { Notice, useStyles, type Theme } from '../design'
import { assertNever, type TranscriptItem, type TurnItem, type UserItem } from '../transcript/model'

const SENT: Record<NonNullable<UserItem['status']>, string> = {
  sending: 'Sending…',
  failed: 'Not sent.'
}

/** A turn's reply as plain text: its text parts, in the host's order, joined (R33). */
function replyOf(turn: TurnItem): string {
  return turn.parts.flatMap(part => (part.kind === 'text' ? [part.text] : [])).join('\n\n')
}

/** The line under a turn: the reply is arriving, or why it failed. Other states show no line. */
function turnStatus(turn: TurnItem): string | undefined {
  if (turn.state === 'running') return 'Replying…'
  if (turn.state === 'failed') return turn.error?.message ?? 'The reply failed.'
  return undefined
}

export function Transcript({ items }: { items: readonly TranscriptItem[] }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.transcript}>
      {items.map(item => {
        switch (item.kind) {
          case 'notice':
            return <Notice key={item.id}>{item.text}</Notice>
          case 'user':
            return (
              <View key={item.id} style={styles.message}>
                <Text style={styles.role}>You</Text>
                {item.text !== '' && <Text selectable style={styles.text}>{item.text}</Text>}
                {item.status && <Text style={styles.status}>{SENT[item.status]}</Text>}
              </View>
            )
          case 'turn': {
            const text = replyOf(item)
            const status = turnStatus(item)
            if (text === '' && status === undefined) return null
            return (
              <View key={item.id} style={styles.message}>
                <Text style={styles.role}>Agent</Text>
                {text !== '' && <Text selectable style={styles.text}>{text}</Text>}
                {status !== undefined && <Text style={styles.status}>{status}</Text>}
              </View>
            )
          }
          case 'pluginCard':
            // The plain-text view draws the agent's words only; plugin cards come with #90.
            return null
          default:
            return assertNever(item)
        }
      })}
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
