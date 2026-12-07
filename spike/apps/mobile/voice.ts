// Spike #22 item 6: a GPT-Live call through Hermes core, after Hermes Desktop's
// apps/desktop/src/lib/voice-live.ts (VoiceLiveSession.start). The WebRTC implementation is passed in:
// Chromium's on desktop, react-native-webrtc's on mobile. No delegation, mute or history: only what
// the item measures (the call connects, audio both ways, echo cancellation). Throwaway code.

export interface VoiceRtc {
  // Standard RTCPeerConnection and getUserMedia; react-native-webrtc's match closely enough.
  createPeer(): RTCPeerConnection
  getMicrophone(constraints: MediaStreamConstraints): Promise<MediaStream>
  // Chromium needs an <audio> element for the remote track; react-native-webrtc plays it itself.
  playRemote(track: MediaStreamTrack): void
  // Optional diagnostics: the audio inputs, and a peak meter (0-128) on a stream.
  listMicrophones?(): Promise<Array<{ id: string; label: string }>>
  meter?(stream: MediaStream): () => number
}

export interface VoiceCall {
  stop(): void
}

interface LiveEvent {
  type?: string
  delta?: string
  reason?: string
  error?: { code?: string; message?: string }
  usage?: { seconds?: number }
}

const ICE_GATHER_TIMEOUT_MS = 10_000

function waitForIce(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise(resolve => {
    // Trickle is fine: the vendor answers with the candidates it has.
    const timer = setTimeout(resolve, ICE_GATHER_TIMEOUT_MS)
    peer.addEventListener('icegatheringstatechange', () => {
      if (peer.iceGatheringState === 'complete') {
        clearTimeout(timer)
        resolve()
      }
    })
  })
}

export async function startVoiceCall(
  base: string,
  headers: Record<string, string>,
  rtc: VoiceRtc,
  post: (url: string, headers: Record<string, string>, body?: string) => Promise<{ status: number; body: string }>,
  log: (line: string) => void,
  microphoneId?: string
): Promise<VoiceCall> {
  const t0 = Date.now()
  const since = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`
  const peer = rtc.createPeer()
  let mic: MediaStream | null = null
  const turns = { user: '', assistant: '' }
  const flush = (who: 'user' | 'assistant') => {
    if (turns[who].trim()) log(`VOICE ${who}: ${turns[who].trim().slice(0, 200)}`)
    turns[who] = ''
  }

  // Peaks every 2 s while the call runs: which side is silent, if one is.
  const meters: Array<[string, () => number]> = []
  const meterTimer = setInterval(() => {
    if (meters.length) log(`VOICE level ${meters.map(([name, peak]) => `${name} ${peak()}`).join(', ')} (0-128)`)
  }, 2000)

  peer.addEventListener('track', (e: RTCTrackEvent) => {
    log(`VOICE remote ${e.track.kind} track at ${since()} (muted=${e.track.muted}, ${e.track.readyState})`)
    rtc.playRemote(e.track)
    if (rtc.meter) meters.push(['remote', rtc.meter(new MediaStream([e.track]))])
  })
  peer.addEventListener('connectionstatechange', () => log(`VOICE connection ${peer.connectionState} at ${since()}`))

  // Any failure before the answer is applied releases the mic and the meters.
  let events!: RTCDataChannel
  try {
    mic = await rtc.getMicrophone({
      audio: {
        autoGainControl: true,
        echoCancellation: true,
        noiseSuppression: true,
        ...(microphoneId ? { deviceId: { exact: microphoneId } } : {})
      }
    })
    if (rtc.meter) meters.push(['mic', rtc.meter(mic)])
    for (const track of mic.getAudioTracks()) {
      peer.addTrack(track, mic)
      // What the platform actually applied, not what was asked for.
      const s = (track.getSettings?.() ?? {}) as MediaTrackSettings
      log(`VOICE mic "${track.label}" echoCancellation=${s.echoCancellation} noiseSuppression=${s.noiseSuppression} autoGainControl=${s.autoGainControl}`)
    }

    // The data channel must exist before the offer so its m-line is negotiated.
    events = peer.createDataChannel('oai-events')
    events.addEventListener('open', () => log(`VOICE events channel open at ${since()}`))
    const seen = new Set<string>()
    events.addEventListener('message', (m: MessageEvent) => {
      let e: LiveEvent
      try {
        e = JSON.parse(String(m.data)) as LiveEvent
      } catch {
        return
      }
      if (e.type && !seen.has(e.type)) {
        seen.add(e.type)
        log(`VOICE first ${e.type} event at ${since()}`)
      }
      switch (e.type) {
        case 'session.started':
          log(`VOICE session started at ${since()}`)
          break
        case 'session.input_transcript.delta':
          flush('assistant')
          turns.user += e.delta ?? ''
          break
        case 'session.output_transcript.delta':
          flush('user')
          turns.assistant += e.delta ?? ''
          break
        case 'session.delegation.created':
          log('VOICE the live model asked Hermes for help (delegation; not handled in the spike)')
          break
        case 'error':
          log(`VOICE error ${e.error?.code ?? ''}: ${e.error?.message ?? ''}`)
          break
        case 'session.closed':
          flush('user')
          flush('assistant')
          log(`VOICE session closed (${e.reason ?? 'closed'}), billed ${e.usage?.seconds ?? '?'} s`)
          break
      }
    })

    const offer = await peer.createOffer({})
    await peer.setLocalDescription(offer)
    await waitForIce(peer)
    const sdp = peer.localDescription?.sdp
    if (!sdp) throw new Error('no local SDP offer')
    log(`VOICE offer ready at ${since()}, asking Hermes for a session`)

    const res = await post(
      `${base.replace(/\/+$/, '')}/api/audio/voice-live/session`,
      { ...headers, 'Content-Type': 'application/json' },
      JSON.stringify({ sdp, history: [] })
    )
    if (res.status !== 200) {
      throw new Error(`voice-live/session -> ${res.status} ${res.body.slice(0, 300)}`)
    }
    const answer = JSON.parse(res.body) as { ok?: boolean; session?: { id?: string }; transport?: { sdp?: string } }
    if (!answer.ok || !answer.transport?.sdp) throw new Error('voice-live/session answered without an SDP')
    await peer.setRemoteDescription({ type: 'answer', sdp: answer.transport.sdp })
    log(`VOICE answer applied at ${since()}; talk now`)
  } catch (error) {
    clearInterval(meterTimer)
    mic?.getTracks().forEach(t => t.stop())
    peer.close()
    throw error
  }

  let stopped = false
  return {
    stop() {
      if (stopped) return
      stopped = true
      if (events.readyState === 'open') events.send(JSON.stringify({ type: 'session.close' }))
      // Give Hermes a moment to answer session.closed (with the billed seconds), then hang up.
      setTimeout(() => {
        clearInterval(meterTimer)
        mic?.getTracks().forEach(t => t.stop())
        peer.close()
        log(`VOICE hung up after ${since()}`)
      }, 1500)
    }
  }
}
