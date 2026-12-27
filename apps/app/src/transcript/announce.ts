import { AccessibilityInfo } from 'react-native'
import type { TranscriptHost } from './dom/host'

/** `host.announce` (design 0005 §5.2, §10): the DOM calls it on mobile with a completed reply. */
export const announce: TranscriptHost['announce'] = async text => {
  // Callbacks from the WebView are untrusted runtime input.
  if (typeof text !== 'string' || text === '') return
  AccessibilityInfo.announceForAccessibility(text)
}
