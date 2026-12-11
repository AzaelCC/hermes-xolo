// Spike #1 prototype: a delegation is an ordinary Hermes turn on the call's session, submitted
// with the voice-live surface so the host adds its spoken-reply note and the recent exchange.
import type { Gateway } from '../state/gateway'
import type { DelegationRunner } from './call'


export function gatewayDelegations(gateway: Gateway, sessionId: string, randomId: () => string): DelegationRunner {
  return {
    async run(request, context, on) {
      let buffer = ''
      let streamed = false
      await new Promise<void>((resolve, reject) => {
        const off = gateway.onEvent(event => {
          if (event.session_id !== sessionId) return
          const payload = (event.payload ?? {}) as Record<string, unknown>
          if (event.type === 'tool.start') on.progress(`Hermes is working: ${String(payload.name ?? 'a tool')}. Not done yet.`)
          if (event.type === 'message.delta' && typeof payload.text === 'string') {
            streamed = true
            buffer += payload.text
            const cut = buffer.lastIndexOf('. ')
            if (cut > 0) { on.text(buffer.slice(0, cut + 1)); buffer = buffer.slice(cut + 2) }
          }
          if (event.type === 'message.complete') {
            off()
            if (buffer.trim()) on.text(buffer.trim())
            else if (!streamed && typeof payload.text === 'string' && payload.text.trim()) on.text(payload.text.trim())
            resolve()
          }
          if (event.type === 'error') { off(); reject(new Error('the Hermes turn failed')) }
        })
        gateway.request('prompt.submit', {
          submission_id: randomId(), session_id: sessionId, text: request,
          surface: 'voice-live', voice_context: context
        }).catch((error: unknown) => { off(); reject(error instanceof Error ? error : new Error(String(error))) })
      })
    }
  }
}
