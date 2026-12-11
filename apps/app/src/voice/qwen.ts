// Spike #1 prototype: Qwen-Omni-Realtime through Xolo's plugin. WebRTC like GPT-Live; the plugin
// swaps the offer for the answer with the key it holds. Delegation is a function call to the one
// tool the plugin declares; the result goes back as a function_call_output, so Qwen speaks it in
// one piece once Hermes is done (it has no commentary stream).
import type { HostRequest, LiveProvider, ProviderSink } from './call'

interface QwenEvent {
  type?: string
  delta?: string
  transcript?: string
  name?: string
  call_id?: string
  arguments?: string
  error?: { code?: string; message?: string }
}

interface SessionAnswer {
  transport?: { sdp?: string }
  events_channel?: string
  session_update?: Record<string, unknown>
  delegation_tool?: string
}

export function qwenProvider(): LiveProvider {
  let events: RTCDataChannel | null = null
  let config: SessionAnswer = {}
  let sink: ProviderSink | null = null
  const pending = new Map<string, string>()
  let configured: () => void = () => undefined
  let failed: (error: Error) => void = () => undefined
  const ready = new Promise<void>((resolve, reject) => { configured = resolve; failed = reject })
  const send = (event: Record<string, unknown>) => {
    if (events?.readyState === 'open') events.send(JSON.stringify(event))
  }

  function onEvent(raw: unknown): void {
    let event: QwenEvent
    try { event = JSON.parse(String(raw)) as QwenEvent } catch { return }
    if (!sink) return
    switch (event.type) {
      case 'session.created':
        if (config.session_update) send(config.session_update)
        break
      case 'session.updated': configured(); break
      case 'input_audio_buffer.speech_started': sink.speaking?.(false); break
      case 'conversation.item.input_audio_transcription.completed':
        sink.transcript('user', event.transcript ?? '')
        break
      case 'response.audio_transcript.done': sink.transcript('assistant', event.transcript ?? ''); break
      case 'response.function_call_arguments.done':
        if (event.name === config.delegation_tool && event.call_id) {
          let request: string | null = null
          try { request = (JSON.parse(event.arguments ?? '{}') as { request?: string }).request ?? null } catch { /* the transcript stands in */ }
          pending.set(event.call_id, '')
          sink.delegation(event.call_id, request)
        }
        break
      case 'error':
        sink.error(event.error?.message ?? 'Qwen error', false)
        failed(new Error(event.error?.message ?? 'Qwen error'))
        break
    }
  }

  return {
    id: 'qwen',
    prepare(peer, providerSink) {
      sink = providerSink
      // Qwen opens its own channel and listens only there; ours exists so the offer has an m-line.
      peer.createDataChannel('oai-events')
      peer.addEventListener('datachannel', (event: RTCDataChannelEvent) => {
        if (config.events_channel && event.channel.label !== config.events_channel) return
        events = event.channel
        events.addEventListener('message', (message: MessageEvent) => onEvent(message.data))
      })
    },
    async exchange(host: HostRequest, sdp: string) {
      config = await host('POST', '/api/plugins/xolo/voice/qwen/session', { sdp }) as SessionAnswer
      if (!config.transport?.sdp) throw new Error('Qwen session creation failed')
      return config.transport.sdp
    },
    ready: () => ready,
    progress() { /* Qwen has no channel for quiet progress; the persona says it is checking. */ },
    reply(callId, text, final) {
      if (!pending.has(callId)) return
      const sofar = `${pending.get(callId) ?? ''} ${text}`.trim()
      if (!final) { pending.set(callId, sofar); return }
      pending.delete(callId)
      send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: sofar } })
      send({ type: 'response.create' })
    },
    hangUp() { events?.close() }
  }
}
