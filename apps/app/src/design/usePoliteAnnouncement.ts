import { useEffect } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

/** Android and web use live regions. iOS queues the new message for VoiceOver. */
export function usePoliteAnnouncement(message?: string) {
  useEffect(() => {
    if (Platform.OS === 'ios' && message) {
      AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true })
    }
  }, [message])
}
