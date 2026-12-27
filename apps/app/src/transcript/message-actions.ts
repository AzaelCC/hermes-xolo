// What a message's actions work on (design 0005 §7.1, §7.2). Pure, and shared by the action row in
// the DOM component and the native sheet, so both copy and name a message the same way.
import { formatDuration } from './dom/tool-view'
import type { TranscriptItem, TurnItem, UserItem } from './model'

/** The items that are messages: they carry actions. */
export type Message = UserItem | TurnItem

export const isMessage = (item: TranscriptItem): item is Message =>
  item.kind === 'user' || item.kind === 'turn'

/**
 * What Copy takes (§7.2): the user's text, or the Markdown of a reply's text parts, without its
 * tool rows or reasoning. Empty for a turn that has written nothing.
 */
export function messageText(message: Message): string {
  if (message.kind === 'user') return message.text
  return message.parts
    .flatMap(part => (part.kind === 'text' && part.text.trim() !== '' ? [part.text] : []))
    .join('\n\n')
}

/** When the message was written: a live reply's end, else its stored time. Epoch ms. */
export function messageAt(message: Message): number | undefined {
  return message.kind === 'user' ? message.at : message.endedAt ?? message.at
}

/** "12:43", as the device writes a time of day. */
export const clockTime = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/**
 * The sheet's title (§7.1): "Your message · 12:43", "Reply · 12:45 · 19 s". What this device or the
 * host does not say is left out: only a turn seen running has a duration.
 */
export function messageTitle(message: Message): string {
  const at = messageAt(message)
  const words = [message.kind === 'user' ? 'Your message' : 'Reply']
  if (at !== undefined) words.push(clockTime(at))
  if (message.kind === 'turn' && message.startedAt !== undefined && message.endedAt !== undefined) {
    words.push(formatDuration((message.endedAt - message.startedAt) / 1000))
  }
  return words.join(' · ')
}
