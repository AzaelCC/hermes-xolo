// The demo host: an in-memory AppApi with one signed-in host and the mockups' sessions, so screens
// can be checked on Electron and phone builds without a Hermes Agent (design 0003 §12.2, task 1;
// DESIGN.md › Checking your screen). It makes no requests and holds no secrets.
//
// `demoMode` is read at bundle time: Expo inlines `process.env.EXPO_PUBLIC_*`, so a build made
// without `EXPO_PUBLIC_XOLO_DEMO=1` never constructs any of this. Only `app/_layout.tsx` imports it.
import type { AppApi, HostSummary } from '@xolo/data'
import type {
  ConnectionState,
  GatewayEvent,
  ServerRequest,
  TranscriptMessage
} from '@xolo/hermes-client/gateway'
import type { AuthState, HostApi, HostId } from '@xolo/hermes-client/host'
import { DEMO_CWD, demoFileAnswer } from './fixtures'
import { everyKindRows, LARGE_SESSION_TITLE, largeSessionRows } from './sessions'
import { demoTurnScript } from './turn'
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

const minutesAgo = (minutes: number): number => Math.round((Date.now() - minutes * 60_000) / 1000)

interface DemoSession {
  id: string
  title: string
  preview?: string
  last_active_at: number
}

/** The mockups' session list (docs/design/0003-design-language/). */
function initialSessions(): DemoSession[] {
  return [
    {
      id: 's1',
      title: 'Flaky upload test in CI',
      preview: 'The retry wrapper hides the real failure: the upload resolves before the server writes the file.',
      last_active_at: minutesAgo(3)
    },
    {
      id: 's2',
      title: 'Plan the kitchen renovation budget',
      preview: 'Cabinets are the biggest line. Here is a table with three options and their totals.',
      last_active_at: minutesAgo(52)
    },
    {
      id: 's3',
      title: 'Summarise the Q3 reading list',
      preview: 'Seven books, grouped by theme, with a one-line takeaway for each.',
      last_active_at: minutesAgo(60 * 5)
    },
    {
      id: 's4',
      title: 'Rust lifetimes question',
      preview: 'The borrow ends at the last use, not at the end of the block (non-lexical lifetimes).',
      last_active_at: minutesAgo(60 * 26)
    },
    {
      id: 's5',
      title: 'Draft a reply to the landlord',
      preview: 'A short, firm message that cites the lease clause about repairs.',
      last_active_at: minutesAgo(60 * 24 * 3)
    },
    {
      id: 's6',
      title: 'Compare two standing desks',
      preview: 'The cheaper frame wobbles above 110 cm; the other does not.',
      last_active_at: minutesAgo(60 * 24 * 6)
    },
    {
      id: 's7',
      title: LARGE_SESSION_TITLE,
      preview: 'A generated session: every row is a prompt and its answer, for R17’s scroll test.',
      last_active_at: minutesAgo(60 * 24 * 9)
    }
  ]
}

const STREAMED_REPLY =
  'This is the demo host: no agent is running, and this reply is scripted. It streams in the way a real one does.'

/** Between two chunks of the scripted reply, and from the last chunk to `message.complete`. */
const CHUNK_MS = 60
const SETTLE_MS = 300

const unsupported = (): Promise<never> => Promise.reject(new Error('Not in the demo host.'))

function demoHostApi(): HostApi {
  return {
    status: unsupported,
    providers: async () => [],
    authState: async (): Promise<AuthState> => ({ kind: 'signedIn', identity: IDENTITY }),
    signInWithBrowser: unsupported,
    signInWithToken: unsupported,
    cancelSignIn: unsupported,
    signOut: unsupported,
    mintTicket: unsupported,
    // HostFiles reads `GET /api/media?path=` and `GET /api/files/read?path=` (design 0005 §8.1).
    request: async (method, path) => demoFileAnswer(method, path),
    socketPrep: unsupported
  }
}

function demoGateway(): Gateway {
  const sessions = initialSessions()
  // The stored rows the host would keep, built once so a resume always answers the same session.
  const storedRows: Record<string, TranscriptMessage[]> = {
    s1: everyKindRows(),
    s7: largeSessionRows()
  }
  let state: ConnectionState = { kind: 'idle' }
  let turns = 0
  const stateHandlers = new Set<(next: ConnectionState) => void>()
  const eventHandlers = new Set<(event: GatewayEvent) => void>()
  const timers = new Set<ReturnType<typeof setTimeout>>()

  function emit(event: GatewayEvent): void {
    for (const handler of [...eventHandlers]) handler(event)
  }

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
    'session.list': () => ({ sessions }),
    'session.create': () => {
      const stored = `s${sessions.length + 1}`
      sessions.push({ id: stored, title: 'New session', last_active_at: Math.round(Date.now() / 1000) })
      return { session_id: `run-${stored}`, stored_session_id: stored, messages: [] }
    },
    'session.resume': params => {
      const stored = String(params.session_id)
      const session = sessions.find(row => row.id === stored)
      return {
        session_id: `run-${stored}`,
        stored_session_id: stored,
        // The cwd joins a relative path in a reply to a file on the host (design 0005 §6.5, §6.7).
        info: { title: session?.title ?? 'New session', cwd: DEMO_CWD },
        messages: (storedRows[stored] ?? []).map(row => ({ ...row })),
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
    start() {
      // As the real connection: only an idle gateway starts, and `stop()` is final (design 0001 §6.5).
      if (state.kind !== 'idle') return
      state = { kind: 'open' }
      for (const handler of [...stateHandlers]) handler(state)
    },
    stop() {
      clearTimers()
      state = { kind: 'stopped' }
      for (const handler of [...stateHandlers]) handler(state)
    },
    wake: () => {}
  }
}

export function demoApi(): AppApi {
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
    host: (_hostId: HostId) => demoHostApi(),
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
    buildGateway: () => demoGateway(),
    randomId: () => `demo-${++ids}`,
    watchLifecycle: () => () => {}
  }
})()
