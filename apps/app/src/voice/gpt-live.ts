// Spike #1 prototype: GPT-Live through Hermes Agent's core, after Hermes Desktop's
// apps/desktop/src/lib/voice-live.ts. Client delegation: `session.delegation.created` in,
// `session.thinking.append` and `session.commentary.append` out.
import type { HostRequest, LiveProvider, ProviderSink } from './call'

const APPEND_CHAR_LIMIT = 1_400

interface LiveEvent {
  type?: string
  delta?: string
  reason?: string
  delegation?: { id?: string }
  error?: { code?: string | null; message?: string }
  usage?: { seconds?: number }
}

export function gptLiveProvider(): LiveProvider {
  let channel: RTCDataChannel | null = null
  let counter = 0
  let started: () => void = () => undefined
  const ready = new Promise<void>(resolve => { started = resolve })
  const send = (event: Record<string, unknown>) => {
    if (channel?.readyState === 'open') channel.send(JSON.stringify({ event_id: `x_${++counter}`, ...event }))
  }
  return {
    id: 'gpt-live',
    prepare(peer: RTCPeerConnection, sink: ProviderSink) {
      channel = peer.createDataChannel('oai-events')
      channel.addEventListener('message', (message: MessageEvent) => {
        let event: LiveEvent
        try { event = JSON.parse(String(message.data)) as LiveEvent } catch { return }
        switch (event.type) {
          case 'session.started': started(); break
          case 'session.input_transcript.delta': sink.transcript('user', event.delta ?? ''); break
          case 'session.output_transcript.delta': sink.transcript('assistant', event.delta ?? ''); break
          case 'session.delegation.created':
            if (event.delegation?.id) sink.delegation(event.delegation.id, null)
            break
          case 'error':
            if (event.error?.code !== 'context_injection_incomplete') sink.error(event.error?.message ?? 'GPT-Live error', false)
            break
          case 'session.closed': sink.closed(event.reason ?? 'closed', event.usage?.seconds ?? null); break
        }
      })
    },
    async exchange(host: HostRequest, sdp: string) {
      const answer = await host('POST', '/api/audio/voice-live/session', { sdp, history: [] }) as {
        ok?: boolean; transport?: { sdp?: string }
      }
      if (!answer?.ok || !answer.transport?.sdp) throw new Error('GPT-Live session creation failed')
      return answer.transport.sdp
    },
    ready: () => ready,
    progress(delegationId, text) {
      send({ type: 'session.thinking.append', delegation_id: delegationId, content: text.slice(0, APPEND_CHAR_LIMIT) })
    },
    reply(delegationId, text, _final) {
      // GPT-Live speaks each append as it comes; the end of the turn needs no event.
      const clean = text.replace(/\s+/g, ' ').trim()
      for (let i = 0; i < clean.length; i += APPEND_CHAR_LIMIT) {
        send({ type: 'session.commentary.append', delegation_id: delegationId, content: clean.slice(i, i + APPEND_CHAR_LIMIT) })
      }
    },
    hangUp() { send({ type: 'session.close' }) }
  }
}
