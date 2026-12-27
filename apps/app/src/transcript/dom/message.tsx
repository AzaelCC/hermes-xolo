// A message and its actions (design 0005 §7.1). Where the pointer hovers, a row under the message
// shows on hover or focus; it keeps its place while hidden, so nothing shifts. Every message also
// ends with a button for screen readers, which opens the sheet a long press opens. Retry and Edit
// join both later.
import { createContext, useContext, type ReactNode } from 'react'
import { clockTime, messageAt, messageText, type Message as Item } from '../message-actions'
import type { ItemId } from '../model'
import { useCopy } from './copy-button'
import { Glyph } from './glyph'

export interface MessageActions {
  hover: boolean
  showMessageActions(itemId: ItemId): Promise<void>
}

export const MessageActionsContext = createContext<MessageActions>({
  hover: false,
  showMessageActions: async () => {}
})

function ActionRow({ message, text }: { message: Item; text: string }) {
  const { failed, copy } = useCopy(text)
  const at = messageAt(message)
  return (
    <div className="xolo-action-row">
      {failed && <span role="status" className="text-danger">Copy failed. Try again</span>}
      {at !== undefined && <time dateTime={new Date(at).toISOString()}>{clockTime(at)}</time>}
      <button type="button" className="xolo-icon-action" aria-label="Copy" title="Copy" onClick={copy}>
        <Glyph name="copy" size={16} />
      </button>
    </div>
  )
}

export function Message({ item, children }: { item: Item; children: ReactNode }) {
  const { hover, showMessageActions } = useContext(MessageActionsContext)
  const text = messageText(item)
  // A turn that has only worked so far has nothing to act on. The wrapper stays all the same: one
  // that came with the first text would remount the turn, and lose the focus inside it.
  const actions = text !== ''
  return (
    <div className="xolo-message" data-message-id={actions ? item.id : undefined}>
      {children}
      {actions && hover && <ActionRow message={item} text={text} />}
      {actions && (
        <button
          type="button"
          className="xolo-message-actions"
          // Where there is a row, the keyboard uses it; this stays for a screen reader's cursor.
          tabIndex={hover ? -1 : 0}
          onClick={() => { void showMessageActions(item.id).catch(() => {}) }}
        >
          Message actions
        </button>
      )}
    </div>
  )
}
