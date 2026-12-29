// The touch and screen-reader way to a message's actions (design 0005 §7.1): design 0003 §6.8's
// sheet, with the message itself left lit where the transcript draws it.
import { useState } from 'react'
import type { Animated } from 'react-native'
import { ActionSheet, type Spotlight } from '../design'
import { messageTitle, type Message } from './message-actions'

interface MessageSheetProps {
  /** The message as it was when the sheet opened; absent while closed. */
  message: Message | undefined
  /** Why the sheet is back: a Copy that did not happen. */
  problem?: string
  /** Where the message will show; null while that is being worked out. */
  spotlight?: Spotlight | null
  /** The sheet's way in and out, which raises the transcript with it. */
  progress: Animated.Value
  onPanelPlaced(top: number, bottom: number): void
  /** The sheet has left the screen. */
  onClosed(): void
  onCopy(message: Message): void
  onClose(): void
  /** A finger caught the closing sheet and kept it. */
  onReopen(message: Message): void
}

export function MessageSheet({ message, problem, spotlight, progress, onPanelPlaced, onClosed, onCopy, onClose, onReopen }: MessageSheetProps) {
  // The sheet keeps its last message while it closes.
  const [last, setLast] = useState(message)
  if (message !== undefined && message !== last) setLast(message)
  if (last === undefined) return null
  return (
    <ActionSheet
      visible={message !== undefined}
      title={messageTitle(last)}
      quietTitle
      reason={problem}
      spotlight={spotlight}
      progress={progress}
      onPanelPlaced={onPanelPlaced}
      onClosed={onClosed}
      onReopen={() => onReopen(last)}
      items={[{ key: 'copy', label: 'Copy', icon: 'copy', onSelect: () => onCopy(last) }]}
      onClose={onClose}
    />
  )
}
