// Spike #1 prototype: the Android speakerphone switch. iOS needs none: react-native-webrtc puts the
// session in PlayAndRecord/VoiceChat, which plays on the iPad's speakers.
import { Platform } from 'react-native'
import { requireNativeModule } from 'expo'

const native = Platform.OS === 'android'
  ? requireNativeModule<{ setSpeakerphone(on: boolean): string }>('XoloVoiceRoute')
  : null

export function setSpeakerphone(on: boolean): string {
  return native ? native.setSpeakerphone(on) : 'not needed on this platform'
}
