// Spike #1 prototype: react-native-webrtc on iOS and Android. It plays the remote track itself.
import { mediaDevices, RTCPeerConnection } from 'react-native-webrtc'
import { setSpeakerphone } from '../../modules/voice-route'
import type { VoiceRtc } from './call'

export const voiceRtc: VoiceRtc = {
  // react-native-webrtc's classes match the DOM ones closely enough for the call client.
  createPeer: () => new RTCPeerConnection({}) as unknown as globalThis.RTCPeerConnection,
  getMicrophone: async constraints => await mediaDevices.getUserMedia(constraints as never) as unknown as MediaStream,
  playRemote() { setSpeakerphone(true) }
}

export function speaker(on: boolean): string {
  return setSpeakerphone(on)
}
