// Spike #1 prototype: Chromium's WebRTC, for the desktop renderer.
import type { VoiceRtc } from './call'

export const voiceRtc: VoiceRtc = {
  createPeer: () => new RTCPeerConnection(),
  getMicrophone: constraints => navigator.mediaDevices.getUserMedia(constraints),
  playRemote(track) {
    const audio = new Audio()
    audio.autoplay = true
    audio.srcObject = new MediaStream([track])
    void audio.play().catch(() => undefined)
  },
  meter(stream) {
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    context.createMediaStreamSource(stream).connect(analyser)
    const buffer = new Uint8Array(analyser.frequencyBinCount)
    return () => {
      analyser.getByteTimeDomainData(buffer)
      let peak = 0
      for (const sample of buffer) peak = Math.max(peak, Math.abs(sample - 128))
      return peak
    }
  }
}

export function speaker(_on: boolean): string {
  return 'the system output'
}
