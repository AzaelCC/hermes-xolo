// The touch and screen-reader way to a message's actions (design 0005 §7.1): design 0003 §6.8's
// sheet, with the message lifted above its scrim. The WebView sits under the sheet's native layer,
// so what is lifted is the message drawn again, as plain text.
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ActionSheet, useStyles, type Theme } from '../design'
import { plainText } from './dom/plain-text'
import { messageText, messageTitle, type Message } from './message-actions'

interface MessageSheetProps {
  /** The message as it was when the sheet opened; absent while closed. */
  message: Message | undefined
  /** Why the sheet is back: a Copy that did not happen. */
  problem?: string
  onCopy(message: Message): void
  onClose(): void
}

export function MessageSheet({ message, problem, onCopy, onClose }: MessageSheetProps) {
  const styles = useStyles(makeStyles)
  // The sheet keeps its last message while it closes.
  const [last, setLast] = useState(message)
  if (message !== undefined && message !== last) setLast(message)
  if (last === undefined) return null
  const user = last.kind === 'user'
  const text = messageText(last)
  return (
    <ActionSheet
      visible={message !== undefined}
      title={messageTitle(last)}
      quietTitle
      reason={problem}
      preview={(
        <View style={user ? styles.bubble : styles.reply}>
          {/* Selectable: on a phone, holding the message in the transcript opens this sheet. */}
          <Text selectable style={styles.text}>{user ? text : plainText(text)}</Text>
        </View>
      )}
      items={[{ key: 'copy', label: 'Copy', icon: 'copy', onSelect: () => onCopy(last) }]}
      onClose={onClose}
    />
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  bubble: {
    alignSelf: 'flex-end', maxWidth: '80%', paddingVertical: 10, paddingHorizontal: 14,
    borderRadius: t.radius.bubble, backgroundColor: t.colors.surfaceBubble, boxShadow: t.elevation.overlay
  },
  reply: {
    padding: t.space.md, borderRadius: t.radius.card, backgroundColor: t.colors.canvas,
    boxShadow: t.elevation.overlay
  },
  text: { ...t.type.message, color: t.colors.textPrimary }
})
