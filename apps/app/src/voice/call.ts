// Spike #1 prototype, throwaway: one live voice call client, the provider behind an interface.
// Shared here: the peer, the microphone and its level, the transcript, the delegation loop and the
// call's lifecycle. Per provider: how the session is created on the host, which data channel
// carries events, how events read, and how a delegation's result is handed back.

export interface VoiceRtc {
  createPeer(): RTCPeerConnection
  getMicrophone(constraints: MediaStreamConstraints): Promise<MediaStream>
  /** Chromium needs an <audio> element for the remote track; react-native-webrtc plays it itself. */
  playRemote(track: MediaStreamTrack): void
  meter?(stream: MediaStream): () => number
}

/** The host requests a provider needs: HostApi.request, which goes through @xolo/hermes-client. */
export type HostRequest = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<unknown>

export interface TranscriptFragment {
  speaker: 'user' | 'assistant'
  text: string
  at: number
}

/** What a provider reports to the call; the same for every provider. */
export interface ProviderSink {
  transcript(speaker: 'user' | 'assistant', text: string): void
  /** The live model handed work to Hermes. `request` is the model's own wording when it has one. */
  delegation(id: string, request: string | null): void
  /** Whether the remote side is speaking, when the provider reports it. */
  speaking?(on: boolean): void
  error(message: string, fatal: boolean): void
  closed(reason: string, billedSeconds: number | null): void
  log(line: string): void
}

export interface LiveProvider {
  readonly id: string
  /** Before the offer: create the data channel the provider needs and listen to it. */
  prepare(peer: RTCPeerConnection, sink: ProviderSink): void
  /** Swap the offer for the answer through the host, which holds the provider's key. */
  exchange(host: HostRequest, sdp: string): Promise<string>
  /** Resolves once the provider is configured and the microphone may be heard. */
  ready(): Promise<void>
  /** Quiet progress while Hermes works ("Hermes is running: terminal"). Optional per provider. */
  progress(delegationId: string, text: string): void
  /** Part of Hermes' reply. `final` marks the end of the turn. */
  reply(delegationId: string, text: string, final: boolean): void
  hangUp(): void
}

/** Runs one delegation as a Hermes turn and streams its reply. Implemented over the gateway. */
export interface DelegationRunner {
  run(request: string, context: string, on: {
    progress(text: string): void
    text(sentence: string): void
  }): Promise<void>
}

export interface Call {
  stop(): void
  setMuted(muted: boolean): void
  transcript(): TranscriptFragment[]
}

const ICE_GATHER_TIMEOUT_MS = 10_000
const CONTEXT_FRAGMENTS = 40

function waitForIce(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ICE_GATHER_TIMEOUT_MS)
    peer.addEventListener('icegatheringstatechange', () => {
      if (peer.iceGatheringState === 'complete') {
        clearTimeout(timer)
        resolve()
      }
    })
  })
}

/** The recent exchange, newest last, as the voice-live surface's `voice_context` expects. */
export function contextText(fragments: TranscriptFragment[]): string {
  const turns: Array<{ speaker: string; text: string }> = []
  for (const fragment of fragments.slice(-CONTEXT_FRAGMENTS)) {
    const last = turns.at(-1)
    if (last && last.speaker === fragment.speaker) last.text += fragment.text
    else turns.push({ speaker: fragment.speaker, text: fragment.text })
  }
  return turns
    .map(turn => `${turn.speaker === 'user' ? 'User' : 'Voice assistant'}: ${turn.text.replace(/\s+/g, ' ').trim()}`)
    .filter(line => !line.endsWith(': '))
    .join('\n')
}

export async function startCall(options: {
  rtc: VoiceRtc
  provider: LiveProvider
  host: HostRequest
  delegations: DelegationRunner
  log(line: string): void
  onClosed?(reason: string): void
}): Promise<Call> {
  const { rtc, provider, host, delegations, log } = options
  const t0 = Date.now()
  const since = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`
  const peer = rtc.createPeer()
  const fragments: TranscriptFragment[] = []
  const said = { user: '', assistant: '' }
  let active: string | null = null
  let mic: MediaStream | null = null
  let finished = false
  const meters: Array<[string, () => number]> = []
  const meterTimer = setInterval(() => {
    if (meters.length) log(`level ${meters.map(([name, peak]) => `${name} ${peak()}`).join(', ')} (0-128)`)
  }, 2000)

  const flush = (who: 'user' | 'assistant') => {
    if (said[who].trim()) log(`${who}: ${said[who].trim().slice(0, 240)}`)
    said[who] = ''
  }

  function finish(reason: string): void {
    if (finished) return
    finished = true
    flush('user')
    flush('assistant')
    clearInterval(meterTimer)
    mic?.getTracks().forEach(track => track.stop())
    peer.close()
    log(`call ended (${reason}) after ${since()}`)
    options.onClosed?.(reason)
  }

  async function delegate(id: string, request: string | null): Promise<void> {
    active = id
    const context = contextText(fragments)
    const lastUser = [...fragments].reverse().find(f => f.speaker === 'user')?.text ?? ''
    const prompt = (request ?? lastUser).trim() || context.slice(-400)
    const started = Date.now()
    log(`delegation ${id} at ${since()}: ${prompt.slice(0, 160)}`)
    let spoke = false
    try {
      await delegations.run(prompt, context, {
        progress: text => { if (active === id) provider.progress(id, text) },
        text: sentence => {
          if (active !== id) return
          if (!spoke) log(`first Hermes text after ${((Date.now() - started) / 1000).toFixed(1)}s`)
          spoke = true
          provider.reply(id, sentence, false)
        }
      })
      if (active === id) provider.reply(id, spoke ? '' : 'Hermes finished that request without a spoken result.', true)
      log(`delegation ${id} done in ${((Date.now() - started) / 1000).toFixed(1)}s`)
    } catch (error) {
      log(`delegation ${id} failed: ${String(error)}`)
      if (active === id) provider.reply(id, 'Sorry, I could not reach Hermes for that request.', true)
    }
  }

  const sink: ProviderSink = {
    transcript(speaker, text) {
      fragments.push({ speaker, text, at: Date.now() })
      if (fragments.length > 2000) fragments.splice(0, 500)
      flush(speaker === 'user' ? 'assistant' : 'user')
      said[speaker] += text
    },
    delegation(id, request) { void delegate(id, request) },
    error(message, fatal) {
      log(`provider error: ${message}`)
      if (fatal) finish('error')
    },
    closed(reason, billed) {
      log(`provider closed the session (${reason})${billed === null ? '' : `, billed ${billed} s`}`)
      finish(reason)
    },
    log
  }

  peer.addEventListener('track', (event: RTCTrackEvent) => {
    log(`remote ${event.track.kind} track at ${since()}`)
    rtc.playRemote(event.track)
    if (rtc.meter) meters.push(['remote', rtc.meter(new MediaStream([event.track]))])
  })
  peer.addEventListener('connectionstatechange', () => {
    log(`connection ${peer.connectionState} at ${since()}`)
    if (peer.connectionState === 'failed') finish('connection_lost')
  })

  try {
    mic = await rtc.getMicrophone({ audio: { autoGainControl: true, echoCancellation: true, noiseSuppression: true } })
    if (rtc.meter) meters.push(['mic', rtc.meter(mic)])
    for (const track of mic.getAudioTracks()) {
      // Silent until the provider is configured (Qwen asks for that); GPT-Live is ready at once.
      track.enabled = false
      peer.addTrack(track, mic)
      const settings = (track.getSettings?.() ?? {}) as MediaTrackSettings
      log(`mic "${track.label}" echoCancellation=${settings.echoCancellation} noiseSuppression=${settings.noiseSuppression}`)
    }
    provider.prepare(peer, sink)
    await peer.setLocalDescription(await peer.createOffer({}))
    await waitForIce(peer)
    const sdp = peer.localDescription?.sdp
    if (!sdp) throw new Error('no local SDP offer')
    log(`offer ready at ${since()}, asking the host for a ${provider.id} session`)
    const answer = await provider.exchange(host, sdp)
    await peer.setRemoteDescription({ type: 'answer', sdp: answer })
    await provider.ready()
    for (const track of mic.getAudioTracks()) track.enabled = true
    log(`${provider.id} ready at ${since()}; talk now`)
  } catch (error) {
    finish('failed to start')
    throw error
  }

  return {
    stop() {
      if (finished) return
      provider.hangUp()
      setTimeout(() => finish('hung up'), 1500)
    },
    setMuted(muted) {
      for (const track of mic?.getAudioTracks() ?? []) track.enabled = !muted
    },
    transcript: () => [...fragments]
  }
}
