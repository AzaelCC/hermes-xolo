import { test } from 'vitest'
import type {
  CanonicalSnapshot, ClientCapabilitiesResult, MessageCompletePayload, SessionListResult
} from '@xolo/hermes-vendored/gateway-contract.generated'
import { GatewayConnection, type ConnectionState, type GatewayEvent, type GatewayEventName } from '../src/gateway'
import { HostSession, type HttpTransport, type SocketOpener } from '../src/host'
import { MemorySecretStore } from '../src/testing'
import {
  check, cleanupSessions, failureMessage, Journal, LiveCheckError, readSettings, recordCalls, resumeSettled, type SentCall,
  waitForFreedRing
} from './support'

function isEvent<K extends GatewayEventName>(event: GatewayEvent, type: K): event is GatewayEvent<K> {
  return event.type === type
}

function deltaText(event: GatewayEvent): string {
  return isEvent(event, 'message.delta') && typeof event.payload?.text === 'string' ? event.payload.text : ''
}

test('the pinned Hermes Agent signs in, streams, and resumes after an orphan reap', async () => {
  const settings = readSettings(process.env)
  const events = new Journal<GatewayEvent>()
  const states = new Journal<ConnectionState>()
  const resyncs = new Journal<string[]>()
  const http: { path: string; status: number }[] = []
  const storedIds = new Set<string>()
  const createdTitles = new Set<string>()
  const title = `xolo-live-${crypto.randomUUID()}`
  let stage = 'public endpoints'
  let failure: string | undefined
  let online: Promise<void> | undefined
  let restoreNetwork: (() => void) | undefined
  let socket: WebSocket | undefined
  /** What the client sent on each socket, in dial order. */
  const sockets: SentCall[][] = []

  const transport: HttpTransport = {
    async send(request) {
      // Pause the next mint before it reaches the network, preserving this connection's
      // replay cursors throughout the outage. No production timing is changed.
      await online
      const response = await fetch(request.url, {
        method: request.method, headers: request.headers, body: request.body,
        signal: request.signal, redirect: 'manual', credentials: 'omit'
      })
      http.push({ path: new URL(request.url).pathname, status: response.status })
      return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() }
    }
  }
  const host = new HostSession({
    id: 'live-test', baseUrl: settings.url, customHeaders: [], allowCleartext: true
  }, {
    transport, secretStore: new MemorySecretStore(),
    random: {
      bytes: size => crypto.getRandomValues(new Uint8Array(size)),
      sha256: async data => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data)))
    }
  })
  const openSocket: SocketOpener = (url, protocols, headers) => {
    check(Object.keys(headers).length === 0, 'The live suite expects a host without custom headers.')
    socket = new WebSocket(url, protocols)
    const calls: SentCall[] = []
    sockets.push(calls)
    recordCalls(socket, calls)
    return socket
  }
  const connection = new GatewayConnection(host, openSocket)
  connection.onEvent(event => events.push(event))
  connection.onState(state => states.push(state))
  connection.onResync(ids => resyncs.push(ids))

  async function open(): Promise<void> {
    if (connection.state.kind === 'open') return
    const cursor = states.entries.length
    if (connection.state.kind === 'idle') connection.start()
    else connection.wake()
    await states.waitFor(state => state.kind === 'open', cursor)
  }

  async function create(suffix: string): Promise<CanonicalSnapshot> {
    const sessionTitle = `${title}-${suffix}`
    createdTitles.add(sessionTitle)
    const result = await connection.request<CanonicalSnapshot>('session.create', {
      title: sessionTitle, request_id: crypto.randomUUID(), source: 'gui', toolsets: []
    })
    // Register ids before checking the rest of the answer, so failures still clean up.
    if (result.stored_session_id) storedIds.add(result.stored_session_id)
    check(result.stored_session_id && result.session_id, 'Session creation did not return both ids.')
    return result
  }

  async function complete(sessionId: string, cursor: number): Promise<MessageCompletePayload> {
    const event = await events.waitFor(
      entry => entry.session_id === sessionId && (entry.type === 'message.complete' || entry.type === 'error'),
      cursor, 90_000
    )
    check(isEvent(event, 'message.complete'), 'The host reported a turn error.')
    const payload = event.payload
    check(payload, 'The completion event had no payload.')
    check(payload.status === 'complete' && typeof payload.text === 'string' && payload.text.length > 0 &&
      !payload.error && !payload.partial, 'The streamed turn did not complete successfully.')
    return payload
  }

  try {
    const status = await host.status()
    check(status.version.length > 0, 'Status did not report a version.')

    stage = 'session-token sign-in and providers'
    await host.signInWithToken(settings.token.reveal())
    check((await host.authState()).kind === 'signedIn', 'Session-token sign-in did not persist.')
    check(Array.isArray(await host.providers()), 'Providers did not return a list.')

    stage = 'ticket fallback'
    const ticket = await host.mintTicket()
    // The documented gateway surface has no webapp tickets. The provider-only auth
    // route must refuse this deployment token without expiring it.
    check(http.some(call => call.path.endsWith('/api/webapp/socket-ticket') && call.status === 404),
      'Use the gateway’s private listener for this suite (webapp ticket route must return 404).')
    check(http.some(call => call.path.endsWith('/api/auth/ws-ticket') && call.status === 401),
      'The deployment token did not get the expected provider-session ticket refusal.')
    check(ticket.kind === 'urlToken', 'The session-token socket fallback was not selected.')
    check((await host.authState()).kind === 'signedIn', 'Ticket refusal expired the deployment token.')

    stage = 'gateway.ready and client.capabilities'
    await open()
    const ready = await events.waitFor(event => event.type === 'gateway.ready')
    check(isEvent(ready, 'gateway.ready') && typeof ready.payload?.replay_epoch === 'string' && ready.payload.replay_epoch.length > 0,
      'gateway.ready did not carry a process replay_epoch.')
    check(ready.payload.resumed_handshake === true,
      'gateway.ready did not advertise the folded handshake (resumed_handshake).')
    const capabilities = await connection.request<ClientCapabilitiesResult>('client.capabilities', {
      server_requests: false, desktop_local: false
    })
    check(Array.isArray(capabilities.server_requests), 'client.capabilities did not answer the handshake.')

    stage = 'session listing and streamed completion'
    const first = await create('complete')
    const cursor = events.entries.length
    await connection.request('prompt.submit', {
      submission_id: crypto.randomUUID(),
      session_id: first.session_id, text: 'Reply with exactly XOLO_LIVE_OK. Do not use tools.'
    })
    const completed = await complete(first.session_id, cursor)
    check(typeof completed.text === 'string' && completed.text.includes('XOLO_LIVE_OK'),
      'The completed reply did not contain the requested marker.')
    check(events.entries.slice(cursor).some(event => event.session_id === first.session_id &&
      deltaText(event).length > 0),
    'The reply did not stream any text deltas.')
    const listed = await connection.request<SessionListResult>('session.list', { title: `${title}-complete`, limit: 100 })
    check(listed.sessions.some(session => session.id === first.stored_session_id),
      'The created session was absent from session.list.')

    stage = 'mid-stream disconnect beyond the orphan grace'
    const dropped = await create('drop')
    connection.setShownSessions([dropped.session_id])
    const streamCursor = events.entries.length
    await connection.request('prompt.submit', {
      submission_id: crypto.randomUUID(),
      session_id: dropped.session_id,
      text: 'Write 200 numbered lines about counting, with one short sentence per line. Start immediately. Do not use tools.'
    })
    await events.waitFor(event => event.session_id === dropped.session_id &&
      deltaText(event).length > 0,
    streamCursor, 90_000)
    check(!events.entries.slice(streamCursor).some(event =>
      event.session_id === dropped.session_id && event.type === 'message.complete'),
    'The second reply finished before a mid-stream drop could be made.')
    const prefix = events.entries.slice(streamCursor).filter(event =>
      event.session_id === dropped.session_id && event.type === 'message.delta')
      .map(deltaText).join('').trimStart()
    const lastSeen = Math.max(...events.entries.filter(event => event.session_id === dropped.session_id)
      .map(event => event.seq ?? 0))
    check(lastSeen > 0 && prefix.length > 0, 'No replay cursor or streamed prefix was captured.')
    online = new Promise<void>(resolve => { restoreNetwork = resolve })
    const stateCursor = states.entries.length
    const resyncCursor = resyncs.entries.length
    check(socket, 'No live socket was available to drop.')
    socket.close(4000)
    await states.waitFor(state => state.kind === 'waiting', stateCursor)
    // This is intentionally wall time: the remote host owns the orphan timer.
    await new Promise<void>(resolve => setTimeout(resolve, settings.graceMs + 1_000))
    online = undefined
    restoreNetwork?.()
    await resyncs.waitFor(ids => ids.includes(dropped.session_id), resyncCursor)

    stage = 'reconnect over client.hello'
    // The replay this reconnect needed came in the hello's answer: one round trip, no fallback.
    const reconnectCalls = (sockets.at(-1) ?? []).filter(call => call.method !== 'gateway.ping')
    check(sockets.length >= 2 && reconnectCalls[0]?.method === 'client.hello' &&
      reconnectCalls[0].watermarks?.includes(dropped.session_id),
    'The reconnect did not open with client.hello carrying the dropped session’s watermark.')
    check(!reconnectCalls.some(call => call.method === 'session.events.since'),
      'The reconnect replayed session by session instead of through client.hello.')

    stage = 'confirming the freed replay ring'
    // A productive detached turn may outlive the grace; the host reaps it only
    // after it finishes. Wait for the answer only a released ring gives before
    // resuming, which attaches a viewer and cancels a pending close.
    const deadline = Date.now() + 90_000
    await waitForFreedRing(connection, dropped.session_id, dropped.replay_epoch, lastSeen, deadline)

    stage = 'session.resume and authoritative transcript recovery'
    const resumed = await resumeSettled(connection, dropped.stored_session_id, deadline)
    check(resumed.running !== true, 'The turn did not settle before the deadline.')
    check(resumed.session_id, 'Resume did not return a runtime id.')
    connection.setShownSessions([resumed.session_id])
    const assistant = resumed.messages.filter(message => message.role === 'assistant')
      .map(message => message.text ?? (typeof message.content === 'string' ? message.content : '')).join('').trimStart()
    check(assistant.length > prefix.length && assistant.startsWith(prefix),
      'The resumed transcript did not recover the missed streamed reply.')
    check(resumed.messages.some(message => message.role === 'user'), 'The resumed transcript lost the submitted prompt.')
    console.info('Live checks passed: token fallback, replay_epoch, capabilities, stream, hello reconnect, orphan reap and resume.')
  } catch (error) {
    // Fixed local diagnostics are safe; upstream errors and socket URLs are not.
    failure = failureMessage(stage, error)
  } finally {
    online = undefined
    restoreNetwork?.()
    try {
      if (createdTitles.size > 0) {
        await open()
        // Recover an id even if a create committed but its reply was lost.
        for (const createdTitle of createdTitles) {
          const found = await connection.request<SessionListResult>('session.list', { title: createdTitle, limit: 100 })
          for (const row of found.sessions) if (row.title === createdTitle) storedIds.add(row.id)
        }
        await cleanupSessions(connection, storedIds)
        for (const createdTitle of createdTitles) {
          const remaining = await connection.request<SessionListResult>('session.list', { title: createdTitle, limit: 100 })
          check(!remaining.sessions.some(session => storedIds.has(session.id)),
            'A live test session remained after cleanup.')
        }
        console.info('Live session cleanup passed.')
      }
    } catch (error) {
      const detail = error instanceof LiveCheckError ? error.message : 'Check this run’s xolo-live sessions on the host.'
      failure = [failure, `Live session cleanup failed after ${stage}. ${detail}`]
        .filter(Boolean).join(' ')
    } finally {
      connection.stop()
      try { await host.signOut() } catch {
        failure = [failure, 'Local live-test sign-out failed.'].filter(Boolean).join(' ')
      }
    }
  }
  if (failure) throw new Error(failure)
})
