// The demo host: an in-memory AppApi with one signed-in host and the mockups' sessions, so screens
// can be checked on Electron and phone builds without a Hermes Agent (design 0003 §12.2, task 1;
// DESIGN.md › Checking your screen). It makes no requests and holds no secrets.
//
// `demoMode` is read at bundle time: Expo inlines `process.env.EXPO_PUBLIC_*`, so a build made
// without `EXPO_PUBLIC_XOLO_DEMO=1` never constructs any of this. Only `app/_layout.tsx` imports it.
import { MemoryOfflineTranscriptBackend, OfflineTranscriptStore, type AppApi, type HostSummary } from '@xolo/data'
import type { ConnectionState, GatewayEvent, ServerRequest } from '@xolo/hermes-client/gateway'
import { HermesError, type AuthState, type HostApi, type HostId } from '@xolo/hermes-client/host'
import { DEMO_CWD, demoFileAnswer } from './fixtures'
import { createDemoSessionHost, type DemoSessionHost } from './session-host'
import { CHUNK_MS, demoTurnScript, SETTLE_MS } from './turn'
import type { Gateway } from '../state/gateway'
import type { StoresPlatform } from '../state/provider'

export const demoMode = process.env.EXPO_PUBLIC_XOLO_DEMO === '1'

export const DEMO_HOST: HostSummary = {
  id: 'demo',
  displayName: 'Studio Mac',
  baseUrl: 'https://studio.tail-net.ts.net',
  allowCleartext: false,
  headerNames: [],
  lastUsedAt: Date.now()
}

const IDENTITY = { userId: 'demo', displayName: 'Demo', provider: 'demo' } as const

const sessionHosts = new WeakMap<HostApi, DemoSessionHost>()

const STREAMED_REPLY =
  'This is the demo host: no agent is running, and this reply is scripted. It streams in the way a real one does.'

const unsupported = (): Promise<never> => Promise.reject(new Error('Not in the demo host.'))

function responseError(response: { status: number; body: unknown }): HermesError {
  const { status, body } = response
  // Only an identifier-like refusal code crosses; prose could echo content or credentials.
  const detail = typeof body === 'object' && body !== null && 'detail' in body ? body.detail : undefined
  const code = typeof detail === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(detail) ? detail : undefined
  const withCode = code === undefined ? {} : { code }
  if (status === 401) return new HermesError({ kind: 'unauthorized' })
  if (status === 429) return new HermesError({ kind: 'rateLimited' })
  if (status >= 500) return new HermesError({ kind: 'server', status, ...withCode })
  return new HermesError({ kind: 'unexpected', status, ...withCode })
}

async function demoRequest(
  sessionHost: DemoSessionHost,
  method: string,
  path: string,
  body?: unknown
): Promise<unknown> {
  const queryAt = path.indexOf('?')
  const route = queryAt === -1 ? path : path.slice(0, queryAt)
  if (route === '/api/media' || route === '/api/files/read') return demoFileAnswer(method, path)
  const response = sessionHost.http(method, path, body)
  if (response.status >= 200 && response.status < 300) return response.body
  throw responseError(response)
}

function demoHostApi(sessionHost: DemoSessionHost): HostApi {
  return {
    status: unsupported,
    providers: async () => [],
    authState: async (): Promise<AuthState> => ({ kind: 'signedIn', identity: IDENTITY }),
    signInWithBrowser: unsupported,
    signInWithToken: unsupported,
    cancelSignIn: unsupported,
    signOut: unsupported,
    mintTicket: unsupported,
    // HostFiles reads `/api/media?path=` and `/api/files/read?path=` (design 0005 §8.1); the
    // session routes are design 0004 §3's REST API.
    request: (method, path, body) => demoRequest(sessionHost, method, path, body),
    socketPrep: unsupported
  }
}

function demoGateway(sessionHost: DemoSessionHost): Gateway {
  let state: ConnectionState = { kind: 'idle' }
  let turns = 0
  const stateHandlers = new Set<(next: ConnectionState) => void>()
  const eventHandlers = new Set<(event: GatewayEvent) => void>()
  const timers = new Set<ReturnType<typeof setTimeout>>()

  function emit(event: GatewayEvent): void {
    for (const handler of [...eventHandlers]) handler(event)
  }

  const unsubscribeSessionHost = sessionHost.subscribe(event => emit(event))

  function clearTimers(): void {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  }

  function after(ms: number, work: () => void): void {
    const timer = setTimeout(() => {
      timers.delete(timer)
      work()
    }, ms)
    timers.add(timer)
  }

  /** Replays a reply in chunks, the way the host streams one (design 0002 §7.3). */
  function streamReply(sessionId: string, text: string): void {
    clearTimers()
    const turnId = `demo-turn-${++turns}`
    emit({ type: 'message.start', session_id: sessionId, payload: { turn_id: turnId } })
    const chunks = text.match(/\S+\s*/g) ?? [text]
    let offset = 0
    chunks.forEach((chunk, index) => {
      const at = offset
      offset += chunk.length
      after(index * CHUNK_MS, () => {
        emit({
          type: 'message.delta',
          session_id: sessionId,
          payload: { turn_id: turnId, text: chunk, segment: 0, offset: at }
        })
      })
    })
    after(chunks.length * CHUNK_MS + SETTLE_MS, () => {
      emit({ type: 'message.complete', session_id: sessionId, payload: { text, status: 'complete' } })
    })
  }

  /** Replays the every-kind session's turn, as the host would run it (design 0005 §13.9). */
  function playScript(sessionId: string): void {
    clearTimers()
    for (const step of demoTurnScript(`demo-turn-${++turns}`)) {
      after(step.at, () => emit({ ...step.event, session_id: sessionId }))
    }
  }

  const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
    'session.list': params => sessionHost.listSessions(params),
    'session.active_list': params => sessionHost.activeList(params),
    'session.create': () => {
      const created = sessionHost.create()
      return { session_id: `run-${created.id}`, stored_session_id: created.id, messages: [] }
    },
    'session.transcript': params => sessionHost.transcript(params),
    'session.resume': params => {
      const stored = String(params.session_id)
      const session = sessionHost.open(stored)
      const rows = session?.transcript ?? []
      const omit = params.omit_messages === true
      return {
        session_id: `run-${stored}`,
        stored_session_id: stored,
        message_count: session?.message_count ?? rows.length,
        // The cwd joins a relative path in a reply to a file on the host (design 0005 §6.5, §6.7).
        info: { title: session?.title ?? 'New session', cwd: DEMO_CWD },
        // `omit_messages: true` attaches without reading the history (design 0004 §8.1).
        ...(omit
          ? { messages: [], messages_omitted: true }
          : { messages: rows.map(row => ({ ...row })) }),
        running: false,
        prompts: []
      }
    },
    'prompt.submit': params => {
      const sessionId = typeof params.session_id === 'string' ? params.session_id : 'run-s1'
      // Only the every-kind session has a scripted turn; every other session replies briefly.
      const stored = sessionId.startsWith('run-') ? sessionId.slice('run-'.length) : sessionId
      if (stored === 's1') playScript(sessionId)
      else streamReply(sessionId, STREAMED_REPLY)
      return { admission_id: 'demo-admission' }
    }
  }

  async function request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const answer = answers[method]
    if (!answer) throw new Error(`The demo host does not answer ${method}.`)
    return answer(params) as T
  }

  return {
    get state() { return state },
    request,
    onEvent: handler => {
      eventHandlers.add(handler)
      return () => { eventHandlers.delete(handler) }
    },
    onRequest: (_handler: (request: ServerRequest) => boolean | void) => () => {},
    onResync: () => () => {},
    onState(handler) {
      stateHandlers.add(handler)
      handler(state)
      return () => { stateHandlers.delete(handler) }
    },
    setShownSessions: () => {},
    setWorkingSessions: () => {},
    start() {
      // As the real connection: only an idle gateway starts, and `stop()` is final (design 0001 §6.5).
      if (state.kind !== 'idle') return
      state = { kind: 'open' }
      for (const handler of [...stateHandlers]) handler(state)
    },
    stop() {
      unsubscribeSessionHost()
      clearTimers()
      state = { kind: 'stopped' }
      for (const handler of [...stateHandlers]) handler(state)
    },
    wake: () => {}
  }
}

export function demoApi(): AppApi {
  const sessionHost = createDemoSessionHost()
  const hostApi = demoHostApi(sessionHost)
  sessionHosts.set(hostApi, sessionHost)
  const offline = new OfflineTranscriptStore({
    backend: new MemoryOfflineTranscriptBackend(),
    hosts: {
      has: async id => id === DEMO_HOST.id,
      exclusive: async work => work(),
      generation: () => 0
    }
  })
  return {
    hosts: {
      list: async () => [DEMO_HOST],
      onChange: () => () => {},
      add: unsupported,
      update: unsupported,
      remove: unsupported,
      markUsed: async () => {}
    },
    sessions: {
      cached: async () => undefined,
      store: async () => {}
    },
    offline: {
      get: (hostId, sessionId) => offline.get(hostId, sessionId),
      put: copy => offline.put(copy),
      touch: (hostId, sessionId, openedAt) => offline.touch(hostId, sessionId, openedAt),
      list: hostId => offline.list(hostId),
      delete: (hostId, sessionId) => offline.delete(hostId, sessionId)
    },
    drafts: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {}
    },
    host: (_hostId: HostId) => hostApi,
    onAuthState(handler: (hostId: HostId, state: AuthState) => void) {
      handler(DEMO_HOST.id, { kind: 'signedIn', identity: IDENTITY })
      return () => {}
    },
    secretsPersist: async () => true,
    reset: async () => {}
  }
}

export const demoPlatform: StoresPlatform = (() => {
  let ids = 0
  return {
    buildGateway: host => {
      const sessionHost = sessionHosts.get(host)
      if (!sessionHost) throw new Error('The demo gateway needs a HostApi from demoApi().')
      return demoGateway(sessionHost)
    },
    randomId: () => `demo-${++ids}`,
    watchLifecycle: () => () => {}
  }
})()
