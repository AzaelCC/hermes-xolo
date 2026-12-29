import type { ActionResult } from '../actions'
import type { ItemId } from '../model'
import type { KeyboardRoom } from '../keyboard-room'
import type { MessageBox } from '../lift'

export type HostFileRef =
  | { kind: 'path'; path: string; purpose: 'image' | 'file' | 'preview' }
  | { kind: 'remoteImage'; url: string }

export type HostFileResult =
  | { ok: true; dataUrl: string; name: string; mimeType: string; size: number }
  | { ok: false; reason: 'notFound' | 'tooLarge' | 'refused' | 'unsupported' | 'offline' | 'failed' }

export type { ActionResult }

// Viewers are added by the rich-content tasks. Until then this callback has no callers.
export type ViewerContent = unknown

/** The only actions available to the transcript document (design 0005 §5.2). */
export interface TranscriptHost {
  requestReset(): Promise<void>
  /** The frame that drew the first rows is on screen, or there are none to draw. Sent once. */
  firstPaint(): Promise<void>
  loadEarlier(): Promise<void>
  openLink(url: string): Promise<void>
  copy(text: string): Promise<void>
  loadHostFile(ref: HostFileRef): Promise<HostFileResult>
  handOffFile(ref: HostFileRef, mode: 'open' | 'save'): Promise<void>
  openViewer(view: ViewerContent): Promise<void>
  /**
   * `box` is where the message shows, from the transcript's top left. `held` says a long press asked,
   * not a button.
   */
  showMessageActions(itemId: ItemId, box: MessageBox | null, held?: boolean): Promise<void>
  /** Where the message being lifted shows now; null if it does not. */
  messageLifted(itemId: ItemId, box: MessageBox | null): Promise<void>
  /** What a keyboard over the transcript would find there, where its view is not resized. */
  keyboardRoom(room: KeyboardRoom): Promise<void>
  retry(turnId: ItemId): Promise<ActionResult>
  edit(userItemId: ItemId, text: string): Promise<ActionResult>
  announce(text: string): Promise<void>
}
