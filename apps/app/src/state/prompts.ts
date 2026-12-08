// Design 0002 §7.7: Phase 0 cannot answer approvals or clarify questions, so it declines them at
// once and the open session shows a notice. A canonical host fans pending prompts out as
// `approval.request` / `clarify.request` events and lists them in `session.resume`'s `prompts`; they
// are answered with `approval.respond` (`choice: 'deny'`) and `clarify.respond` (an empty answer,
// the host's documented skip: gateway/session_pending_controls.py). An older host asks with the
// `approval` and `clarify` server requests instead.
import type { GatewayEvent, ServerRequest } from '@xolo/hermes-client/gateway'
import type { Gateway } from './gateway'

export type PromptKind = 'approval' | 'clarify'

export interface PendingPrompt {
  kind: PromptKind
  promptId: string
  executionGeneration: number
}

export interface DeclinedPrompt {
  /** The runtime session id the prompt belongs to. */
  sessionId: string
  kind: PromptKind
}

export const DECLINED_NOTICE: Record<PromptKind, string> = {
  approval: 'Xolo can’t answer approvals yet, so this one was declined. Answer from another client next time.',
  clarify: 'Xolo can’t answer questions from the agent yet, so this one was skipped. Answer from another client next time.'
}

/** A prompt from an event payload or a snapshot's `prompts`, or undefined when it cannot be read. */
export function readPrompt(value: unknown, kind?: PromptKind): PendingPrompt | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const prompt = value as Record<string, unknown>
  const promptKind = kind ?? prompt.kind
  if (promptKind !== 'approval' && promptKind !== 'clarify') return undefined
  if (typeof prompt.prompt_id !== 'string' || typeof prompt.execution_generation !== 'number') return undefined
  return { kind: promptKind, promptId: prompt.prompt_id, executionGeneration: prompt.execution_generation }
}

export interface PromptDecliner {
  /** Declines a prompt once; reports it to `onDeclined` the first time it is seen. */
  decline(sessionId: string, prompt: PendingPrompt): void
  dispose(): void
}

/** Declines every approval and clarify request that reaches `gateway`. */
export function createPromptDecliner(gateway: Gateway, onDeclined: (declined: DeclinedPrompt) => void): PromptDecliner {
  // A prompt arrives as an event and again in the next snapshot: decline and report it once.
  const seen = new Set<string>()

  function report(key: string, declined: DeclinedPrompt): boolean {
    if (seen.has(key)) return false
    seen.add(key)
    try { onDeclined(declined) } catch { /* observers own their errors */ }
    return true
  }

  function decline(sessionId: string, prompt: PendingPrompt): void {
    const key = `prompt:${prompt.promptId}`
    if (!report(key, { sessionId, kind: prompt.kind })) return
    const answer = prompt.kind === 'approval' ? { choice: 'deny' } : { answer: '' }
    gateway.request(`${prompt.kind}.respond`, {
      session_id: sessionId,
      execution_generation: prompt.executionGeneration,
      prompt_id: prompt.promptId,
      ...answer
    }).catch(() => {
      // The prompt is still pending (the socket dropped, say): the next snapshot lists it again.
      seen.delete(key)
    })
  }

  function onEvent(event: GatewayEvent): void {
    if (event.type !== 'approval.request' && event.type !== 'clarify.request') return
    const prompt = readPrompt(event.payload, event.type === 'approval.request' ? 'approval' : 'clarify')
    if (prompt && event.session_id) decline(event.session_id, prompt)
  }

  function onRequest(request: ServerRequest): boolean {
    if (request.method !== 'approval' && request.method !== 'clarify') return false
    request.respond(request.method === 'approval' ? { choice: 'deny' } : { outcome: 'cancelled' })
    const sessionId = request.params.session_id
    if (typeof sessionId === 'string') report(`request:${request.id}`, { sessionId, kind: request.method })
    return true
  }

  const offEvent = gateway.onEvent(onEvent)
  const offRequest = gateway.onRequest(onRequest)
  return {
    decline,
    dispose() {
      offEvent()
      offRequest()
    }
  }
}
