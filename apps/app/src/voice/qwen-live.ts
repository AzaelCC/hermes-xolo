// Spike #1 prototype: Qwen-Audio Live (qwen-audio-3.1-live) through Xolo's plugin. The plugin
// negotiates WebRTC over a control socket it keeps open for the call; everything else runs on the
// data channel Qwen opens (`txt`). Client delegation as in GPT-Live: `session.delegation.created`
// in, `session.thinking.append` and `session.commentary.append` out. Every client event needs an
// event_id, or Qwen refuses it.
import type { HostRequest, LiveProvider, ProviderSink } from './call'

interface LiveEvent {
  type?: string
  event_id?: string
  delta?: string
  text?: string
  summary?: string
  delegation_id?: string
  reason?: string
  error?: { code?: string; message?: string }
  usage?: { seconds?: number }
}

export function qwenLiveProvider(): LiveProvider {
  let events: RTCDataChannel | null = null
  let counter = 0
  const seen = new Set<string>()
  let opened: () => void = () => undefined
  const ready = new Promise<void>(resolve => { opened = resolve })
  const send = (event: Record<string, unknown>) => {
    if (events?.readyState !== 'open') { console.warn('qwen-live: not sent', event.type); return }
    events.send(JSON.stringify({ event_id: `xolo_${++counter}`, ...event }))
  }
  const results = new Map<string, string>()

  const logged = new Set<string>()
  function onEvent(raw: unknown, sink: ProviderSink): void {
    let event: LiveEvent
    try { event = JSON.parse(String(raw)) as LiveEvent } catch {
      sink.log(`qwen-live: unparsed ${typeof raw} ${Object.prototype.toString.call(raw)}`)
      return
    }
    if (event.type && !event.type.startsWith('session.usage') && (event.type !== 'response.event' || !logged.has(event.type))) {
      logged.add(event.type)
      sink.log(`qwen-live << ${event.type} ${JSON.stringify(event).slice(0, 200)}`)
    }
    if (event.event_id) {
      if (seen.has(event.event_id)) return
      seen.add(event.event_id)
    }
    switch (event.type) {
      case 'session.input_transcript.delta': sink.transcript('user', event.delta ?? event.text ?? ''); break
      case 'session.output_transcript.delta': sink.transcript('assistant', event.delta ?? event.text ?? ''); break
      case 'session.delegation.created':
        if (event.delegation_id) {
          results.set(event.delegation_id, '')
          sink.delegation(event.delegation_id, event.summary ?? null)
        }
        break
      case 'error': sink.error(event.error?.message ?? 'Qwen Live error', false); break
      case 'session.closed': sink.closed(event.reason ?? 'closed', event.usage?.seconds ?? null); break
    }
  }

  return {
    id: 'qwen-live',
    prepare(peer: RTCPeerConnection, sink: ProviderSink) {
      // Qwen may deliver its events on this channel rather than on the one it opens: listen to both.
      const own = peer.createDataChannel('oai-events')
      own.addEventListener('message', (message: MessageEvent) => {
        if (!logged.has('own-channel')) { logged.add('own-channel'); sink.log('qwen-live: events arrive on oai-events') }
        onEvent(message.data, sink)
      })
      peer.addEventListener('datachannel', (event: RTCDataChannelEvent) => {
        sink.log(`qwen-live: server channel "${event.channel.label}" ${event.channel.readyState} binaryType=${event.channel.binaryType}`)
        if (event.channel.label !== 'txt') return
        events = event.channel
        events.addEventListener('message', (message: MessageEvent) => onEvent(message.data, sink))
        events.addEventListener('close', () => sink.log('qwen-live: txt channel closed'))
        if (events.readyState === 'open') opened()
        else events.addEventListener('open', () => opened())
      })
    },
    async exchange(host: HostRequest, sdp: string) {
      const answer = await host('POST', '/api/plugins/xolo/voice/qwen-live/session', { sdp }) as {
        transport?: { sdp?: string }
      }
      if (!answer?.transport?.sdp) throw new Error('Qwen Live session creation failed')
      return answer.transport.sdp
    },
    ready: () => ready,
    progress(delegationId, text) {
      send({ type: 'session.thinking.append', delegation_id: delegationId, content: text.slice(0, 1400) })
    },
    reply(delegationId, text, final) {
      // Qwen Live takes one result per delegation; parts are joined and sent when Hermes is done.
      if (!results.has(delegationId)) return
      const sofar = `${results.get(delegationId) ?? ''} ${text}`.trim()
      if (!final) { results.set(delegationId, sofar); return }
      results.delete(delegationId)
      send({ type: 'session.commentary.append', delegation_id: delegationId, content: sofar })
    },
    hangUp() { send({ type: 'session.close' }) }
  }
}
