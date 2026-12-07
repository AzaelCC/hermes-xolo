// Spike #22 probes shared by the mobile app and the Electron app. Throwaway code: no production code
// comes out of the prototype branch.
import { JsonRpcGatewayClient } from '@xolo/hermes-vendored/json-rpc-gateway'

export { runReplayScenario } from '@xolo/hermes-vendored/scenario/replay-scenario'

export type Log = (line: string) => void

/** Item 1: the globals Hermes' channel and gateway need at runtime, checked on the running engine. */
export function runtimeChecks(): Array<{ name: string; ok: boolean; note: string }> {
  const check = (name: string, fn: () => string) => {
    try {
      return { name, ok: true, note: fn() }
    } catch (error) {
      return { name, ok: false, note: String(error) }
    }
  }
  return [
    check('TextDecoder', () => new TextDecoder().decode(new Uint8Array([104, 105]))),
    check('URL.protocol', () => {
      const p = new URL('wss://host.example:8443/api/ws').protocol
      if (p !== 'wss:') throw new Error(`got ${p}`)
      return p
    }),
    check('DOMException', () => new DOMException('Aborted', 'AbortError').name),
    check('AbortController', () => String(new AbortController().signal.aborted)),
    check('WebSocket.OPEN', () => String((globalThis as { WebSocket?: { OPEN?: number } }).WebSocket?.OPEN)),
    check('crypto.getRandomValues', () => String(crypto.getRandomValues(new Uint8Array(4)).length))
  ]
}

export interface HostConfig {
  baseUrl: string // e.g. https://hermes.example.ts.net
  token: string // session token or native access token
  headerName?: string // e.g. cf-access-token
  headerValue?: string
}

export interface ProbeDeps {
  /** HTTP to the host. Mobile: fetch. Desktop: IPC to Electron main (the renderer is refused by CORS). */
  post: (url: string, headers: Record<string, string>) => Promise<{ status: number; body: string }>
  /** Opens the gateway socket with subprotocols and the custom header. */
  openSocket: (url: string, protocols: string[], headers: Record<string, string>) => WebSocket
  log: Log
}

const authHeaders = (host: HostConfig): Record<string, string> => {
  const h: Record<string, string> = { Authorization: `Bearer ${host.token}` }
  if (host.headerName && host.headerValue) h[host.headerName] = host.headerValue
  return h
}

export interface Gateway {
  client: JsonRpcGatewayClient
  /** A fresh single-use ticket, then a new socket on the same client, so replay watermarks carry over. */
  reconnect: () => Promise<void>
}

/** Item 3: mint a ticket and dial /api/ws. */
export async function connectGateway(host: HostConfig, deps: ProbeDeps): Promise<Gateway> {
  const base = host.baseUrl.replace(/\/+$/, '')
  const wsUrl = `${base.replace(/^http/, 'ws')}/api/ws`
  let protocols: string[] = []

  const mint = async () => {
    // Only Hermes' `webapp` surface mints socket tickets; `gateway run` and `dashboard` answer 404
    // and serve the older /api/auth/ws-ticket (needs a provider session). /api/ws redeems both alike.
    let res = await deps.post(`${base}/api/webapp/socket-ticket?socket=gateway`, authHeaders(host))
    if (res.status === 404) {
      deps.log('webapp socket-ticket unavailable on this surface; using /api/auth/ws-ticket')
      res = await deps.post(`${base}/api/auth/ws-ticket`, authHeaders(host))
    }
    if (res.status !== 200) throw new Error(`ticket mint HTTP ${res.status}: ${res.body.slice(0, 200)}`)
    const ticket = String((JSON.parse(res.body) as { ticket?: unknown }).ticket ?? '')
    if (!ticket) throw new Error('no ticket in response')
    protocols = ['hermes-gateway-v1', `hermes-gateway-ticket.${ticket}`]
    deps.log(`ticket minted (${ticket.length} chars)`)
  }

  const custom: Record<string, string> = {}
  if (host.headerName && host.headerValue) custom[host.headerName] = host.headerValue

  const client = new JsonRpcGatewayClient({
    socketFactory: url => {
      const socket = deps.openSocket(url, protocols, custom)
      socket.addEventListener('close', e => deps.log(`socket closed: code ${e.code} ${e.reason}`))
      // Spike instrumentation: show replay traffic on the wire.
      const send = socket.send.bind(socket)
      let replayId: string | undefined
      socket.send = (data: string) => {
        if (typeof data === 'string' && data.includes('session.events.since')) {
          replayId = (JSON.parse(data) as { id?: string }).id
          deps.log(`-> ${data.slice(0, 200)}`)
        }
        send(data)
      }
      socket.addEventListener('message', m => {
        const text = typeof m.data === 'string' ? m.data : ''
        if ((replayId && new RegExp(`"id":\\s*"${replayId}"`).test(text)) || text.includes('replay_gap')) {
          const parsed = JSON.parse(text) as { result?: { events?: unknown[]; latest_seq?: unknown; truncated?: unknown; replay_epoch?: unknown }; error?: unknown }
          deps.log(`<- replay answer: ${JSON.stringify({ events: parsed.result?.events?.length, latest_seq: parsed.result?.latest_seq, truncated: parsed.result?.truncated, epoch: parsed.result?.replay_epoch, error: parsed.error }).slice(0, 300)} :: ${text.slice(0, 160)}`)
        }
      })
      return socket
    }
  })
  client.onState(state => deps.log(`state: ${state}`))
  const reconnect = async () => {
    await mint()
    await client.connect(wsUrl)
  }
  await reconnect()
  return { client, reconnect }
}

/** Item 4: stream a long reply; the tester drops the network mid-reply. Reconnects with backoff. */
export async function streamAndRecover(
  { client, reconnect }: Gateway,
  log: Log,
  onText: (text: string) => void
): Promise<{ streamed: string; final: string; ok: boolean }> {
  let streamed = ''
  let reconnecting = false
  const offState = client.onState(state => {
    if ((state === 'closed' || state === 'error') && !reconnecting) {
      reconnecting = true
      void (async () => {
        for (let attempt = 1; ; attempt++) {
          try {
            await reconnect()
            log(`reconnected on attempt ${attempt}; watermarks ${JSON.stringify(client.getSeqWatermarks())}`)
            // Spike diagnostics: what the server's replay ring holds for this session now.
            for (const sid of Object.keys(client.getSeqWatermarks())) {
              client
                .request<{ events?: Array<{ seq?: number }>; latest_seq?: number; truncated?: boolean }>('session.events.since', { session_id: sid, last_seen: 0 })
                .then(
                  r => log(`ring for ${sid}: ${r.events?.length ?? 0} events, first seq ${String(r.events?.[0]?.seq)}, latest ${String(r.latest_seq)}, truncated-from-0 ${String(r.truncated)}`),
                  e => log(`ring query failed: ${String(e)}`)
                )
            }
            client.request('session.events.stats').then(
              r => log(`events.stats ${JSON.stringify(r).slice(0, 400)}`),
              e => log(`stats failed: ${String(e)}`)
            )
            break
          } catch (error) {
            log(`reconnect ${attempt} failed: ${String(error)}`)
            await new Promise(r => setTimeout(r, Math.min(1000 * attempt, 5000)))
          }
        }
        reconnecting = false
      })()
    }
  })

  const created = await client.request<{ session_id: string }>('session.create', { source: 'xolo-spike' })
  log(`session ${created.session_id}`)
  client.on('session.replay_gap', e => log(`session.replay_gap ${JSON.stringify(e).slice(0, 200)}`))
  let deltas = 0
  let replayedDeltas = 0
  const done = new Promise<string>(resolve => {
    client.on('message.delta', e => {
      if (e.session_id !== created.session_id) return
      deltas++
      if (e.replayed) replayedDeltas++
      if (deltas === 1) log(`first delta: seq ${String((e as { seq?: unknown }).seq)}`)
      // Item 4 asks for a drop mid-reply: signal it once the reply is visibly streaming.
      if (deltas === 15) log(`DROP NOW: mid-reply after ${deltas} deltas (${streamed.length} chars)`)
      streamed += (e.payload as { text?: string | null } | undefined)?.text ?? ''
      onText(streamed)
    })
    client.on('message.complete', e => {
      if (e.session_id !== created.session_id) return
      const text = (e.payload as { text?: unknown } | undefined)?.text
      resolve(typeof text === 'string' ? text : '')
    })
  })
  await client.request('prompt.submit', {
    session_id: created.session_id,
    text: 'Write the numbers from 1 to 300 in words, one per line, and nothing else.'
  })
  log('prompt sent; waiting for the reply to start streaming')
  const final = await done
  log(`deltas ${deltas} (${replayedDeltas} replayed); streamed ${streamed.length} chars, final ${final.length} chars`)
  offState()
  const ok = final.length > 0 && final === streamed
  log(ok ? 'STREAM+RECOVER: PASS (streamed text equals message.complete text)' : 'STREAM+RECOVER: MISMATCH')
  return { streamed, final, ok }
}
