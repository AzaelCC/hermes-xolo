import * as Haptics from 'expo-haptics'
import { Platform } from 'react-native'

/**
 * The system's long-press haptic (design 0003 §4.8). The press is the document's own, so the WebView
 * gives none: it is asked for here. On Android it is the view's, which follows the touch feedback
 * setting. A phone that cannot give it says nothing.
 */
export function longPressHaptic(): void {
  if (Platform.OS === 'android') {
    void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press).catch(() => {})
  } else if (Platform.OS === 'ios') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {})
  }
}
