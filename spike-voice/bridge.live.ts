/**
 * Spike #1 prototype, throwaway. Runs the delegation half of a live voice call with Xolo's own
 * client: the plugin's Qwen session route through HostSession.request, and each delegation as a
 * prompt.submit (surface voice-live) on a real session. The WebRTC half (probe/rtc_call.py) calls this
 * over loopback HTTP, because Node has no WebRTC.
 */
import { createServer } from 'node:http'
import { test } from 'vitest'
import type { CanonicalSnapshot } from '@xolo/hermes-vendored/gateway-contract.generated'
import { GatewayConnection, type GatewayEvent } from '../packages/hermes-client/src/gateway'
import { HostSession, type HttpTransport } from '../packages/hermes-client/src/host'
import { MemorySecretStore } from '../packages/hermes-client/src/testing'

const url = process.env.XOLO_LIVE_URL ?? ''
const token = process.env.XOLO_LIVE_TOKEN ?? ''
const port = Number(process.env.XOLO_BRIDGE_PORT ?? 47811)

test('voice delegation bridge', async () => {
  const transport: HttpTransport = {
    async send(request) {
      const response = await fetch(request.url, {
        method: request.method, headers: request.headers, body: request.body, signal: request.signal,
        redirect: 'manual', credentials: 'omit'
      })
      return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() }
    }
  }
  const host = new HostSession({ id: 'voice-spike', baseUrl: url, customHeaders: [], allowCleartext: true }, {
    transport, secretStore: new MemorySecretStore(),
    random: {
      bytes: size => crypto.getRandomValues(new Uint8Array(size)),
      sha256: async data => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data)))
    }
  })
  await host.signInWithToken(token)
  const connection = new GatewayConnection(host, (socketUrl, protocols) => new WebSocket(socketUrl, protocols))
  const listeners = new Set<(event: GatewayEvent) => void>()
  connection.onEvent(event => { for (const listener of listeners) listener(event) })
  await new Promise<void>(resolve => {
    const off = connection.onState(state => { if (state.kind === 'open') { off(); resolve() } })
    connection.start()
  })
  const session = await connection.request<CanonicalSnapshot>('session.create', {
    title: `xolo-voice-spike-${Date.now()}`, request_id: crypto.randomUUID(), source: 'gui'
  })

  async function delegate(prompt: string, context: string): Promise<{ text: string; ms: number; tools: string[] }> {
    const started = Date.now()
    const tools: string[] = []
    const done = new Promise<string>((resolve, reject) => {
      const listener = (event: GatewayEvent) => {
        if (event.session_id !== session.session_id) return
        if (event.type === 'tool.start') tools.push(String((event.payload as { name?: string })?.name ?? 'tool'))
        if (event.type === 'message.complete') {
          listeners.delete(listener)
          resolve(String((event.payload as { text?: string })?.text ?? ''))
        }
        if (event.type === 'error') { listeners.delete(listener); reject(new Error('turn error')) }
      }
      listeners.add(listener)
    })
    await connection.request('prompt.submit', {
      submission_id: crypto.randomUUID(), session_id: session.session_id, text: prompt,
      surface: 'voice-live', voice_context: context
    })
    const text = await done
    return { text, ms: Date.now() - started, tools }
  }

  let finish: () => void = () => undefined
  const finished = new Promise<void>(resolve => { finish = resolve })
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      void (async () => {
        try {
          const body = raw ? JSON.parse(raw) as Record<string, string> : {}
          let answer: unknown
          if (req.url === '/session') {
            answer = await host.request('POST', '/api/plugins/xolo/voice/qwen/session', { sdp: body.sdp })
          } else if (req.url === '/providers') {
            answer = await host.request('GET', '/api/plugins/xolo/voice/providers')
          } else if (req.url === '/delegate') {
            answer = await delegate(body.prompt ?? '', body.context ?? '')
          } else if (req.url === '/done') {
            answer = {}
            finish()
          }
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer ?? null))
        } catch (error) {
          res.writeHead(500).end(JSON.stringify({ error: String(error) }))
        }
      })()
    })
  }).listen(port, '127.0.0.1')
  console.log(`bridge ready on ${port}`)
  await finished
  server.close()

  connection.stop()
}, 3_600_000)
