import type { ActionResult } from '../actions'
import type { ItemId } from '../model'
import type { LiftRect } from './lift'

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
  loadEarlier(): Promise<void>
  openLink(url: string): Promise<void>
  copy(text: string): Promise<void>
  loadHostFile(ref: HostFileRef): Promise<HostFileResult>
  handOffFile(ref: HostFileRef, mode: 'open' | 'save'): Promise<void>
  openViewer(view: ViewerContent): Promise<void>
  showMessageActions(itemId: ItemId): Promise<void>
  /** Where the message being lifted shows now, from the transcript's top left; null if it does not. */
  messageLifted(itemId: ItemId, rect: LiftRect | null): Promise<void>
  retry(turnId: ItemId): Promise<ActionResult>
  edit(userItemId: ItemId, text: string): Promise<ActionResult>
  announce(text: string): Promise<void>
}
