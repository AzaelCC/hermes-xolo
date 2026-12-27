// The touch and screen-reader way to a message's actions (design 0005 §7.1): design 0003 §6.8's
// sheet, with the message itself left lit where the transcript draws it.
import { useState } from 'react'
import { ActionSheet, type Spotlight } from '../design'
import { messageTitle, type Message } from './message-actions'

interface MessageSheetProps {
  /** The message as it was when the sheet opened; absent while closed. */
  message: Message | undefined
  /** Why the sheet is back: a Copy that did not happen. */
  problem?: string
  /** Where the message shows, once the document has said. */
  spotlight?: Spotlight
  onPanelPlaced(top: number, bottom: number): void
  onCopy(message: Message): void
  onClose(): void
}

export function MessageSheet({ message, problem, spotlight, onPanelPlaced, onCopy, onClose }: MessageSheetProps) {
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
      onPanelPlaced={onPanelPlaced}
      items={[{ key: 'copy', label: 'Copy', icon: 'copy', onSelect: () => onCopy(last) }]}
      onClose={onClose}
    />
  )
}
