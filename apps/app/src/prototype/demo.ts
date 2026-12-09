// Spike #3 prototype only: an in-memory host with sessions, so the restyled screens can be shown on
// simulators without a Hermes Agent. Turned on by EXPO_PUBLIC_XOLO_DEMO=1 at bundle time.
import type { AppApi, HostSummary } from '@xolo/data'
import type { ConnectionState, GatewayEvent, ServerRequest } from '@xolo/hermes-client/gateway'
import type { AuthState, HostApi, HostId } from '@xolo/hermes-client/host'
import type { Gateway } from '../state/gateway'
import type { StoresPlatform } from '../state/provider'

export const demoMode = process.env.EXPO_PUBLIC_XOLO_DEMO === '1'

const host: HostSummary = {
  id: 'demo' as HostId,
  displayName: 'Studio Mac',
  baseUrl: 'https://studio.tail-net.ts.net',
  allowCleartext: false,
  headerNames: [],
  lastUsedAt: Date.now()
}

const minutesAgo = (minutes: number): number => Math.floor((Date.now() - minutes * 60_000) / 1000)

const SESSIONS = [
  { id: 's1', title: 'Flaky upload test in CI', preview: 'The retry wrapper hides the real failure: the upload resolves before the server writes the file.', last_active_at: minutesAgo(3) },
  { id: 's2', title: 'Plan the kitchen renovation budget', preview: 'Cabinets are the biggest line. Here is a table with three options and their totals.', last_active_at: minutesAgo(52) },
  { id: 's3', title: 'Summarise the Q3 reading list', preview: 'Seven books, grouped by theme, with a one-line takeaway for each.', last_active_at: minutesAgo(60 * 5) },
  { id: 's4', title: 'Rust lifetimes question', preview: 'The borrow ends at the last use, not at the end of the block (non-lexical lifetimes).', last_active_at: minutesAgo(60 * 26) },
  { id: 's5', title: 'Draft a reply to the landlord', preview: 'A short, firm message that cites the lease clause about repairs.', last_active_at: minutesAgo(60 * 24 * 3) },
  { id: 's6', title: 'Untitled', preview: 'Hello! What can I help you with today?', last_active_at: minutesAgo(60 * 24 * 9) }
]

const REPLY = `The retry hides the real failure. \`uploadFile()\` resolves when the request is **sent**, not when the server has written the file, so the next step sometimes reads a file that is not there yet.

Wait for the server's acknowledgement instead:

\`\`\`ts
const receipt = await uploadFile(path)
await receipt.committed // resolves once the file is on disk
expect(await storage.exists(receipt.key)).toBe(true)
\`\`\`

| Run | Before | After |
| --- | --- | --- |
| Local, 200 runs | 6 failures | 0 |
| CI, 50 runs | 9 failures | 0 |

Then drop the \`retry(3)\` wrapper: it only made the failure rarer. See [the upload docs](https://example.com/docs/upload) for \`committed\`.`

const MESSAGES = [
  { role: 'user', text: 'The upload test fails about one run in ten on CI, never locally. It is wrapped in retry(3). What is going on?' },
  { role: 'assistant', text: REPLY },
  { role: 'user', text: 'Makes sense. Can you also check the download test for the same race?' }
]

export function demoApi(): AppApi {
  const unused = async (): Promise<never> => { throw new Error('Not in the demo.') }
  const hostApi = {
    status: unused,
    providers: async () => [],
    authState: async (): Promise<AuthState> => ({ kind: 'signedIn', user: { name: 'Demo' } } as unknown as AuthState),
    signInWithBrowser: unused,
    signInWithToken: unused,
    cancelSignIn: unused,
    signOut: unused,
    mintTicket: unused,
    request: unused,
    socketPrep: unused
  } as unknown as HostApi
  return {
    hosts: {
      list: async () => [host],
      onChange: () => () => {},
      add: async () => host.id,
      update: unused,
      remove: unused,
      markUsed: async () => {}
    },
    sessions: { cached: async () => undefined, store: async () => {} },
    host: () => hostApi,
    onAuthState(listener) {
      const timer = setTimeout(() => listener(host.id, { kind: 'signedIn' } as unknown as AuthState), 0)
      return () => clearTimeout(timer)
    },
    secretsPersist: async () => true,
    reset: async () => {}
  } as AppApi
}

function demoGateway(): Gateway {
  let state: ConnectionState = { kind: 'idle' }
  const stateHandlers = new Set<(next: ConnectionState) => void>()
  const eventHandlers = new Set<(event: GatewayEvent) => void>()
  const add = <T>(set: Set<T>, handler: T) => { set.add(handler); return () => { set.delete(handler) } }
  const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
    'session.list': () => ({ sessions: SESSIONS }),
    'session.create': () => ({ session_id: 'run-new', stored_session_id: 'new', messages: [] }),
    'session.resume': params => ({
      session_id: `run-${String(params.session_id)}`,
      stored_session_id: params.session_id,
      info: { title: SESSIONS.find(row => row.id === params.session_id)?.title ?? 'New session' },
      messages: params.session_id === 's1' ? MESSAGES : [],
      running: false
    }),
    'prompt.submit': () => ({ admission_id: 'a1' })
  }
  return {
    get state() { return state },
    request: (async (method: string, params: Record<string, unknown> = {}) => {
      const answer = answers[method]
      if (!answer) throw new Error(`The demo does not answer ${method}.`)
      return answer(params)
    }) as Gateway['request'],
    onEvent: handler => add(eventHandlers, handler),
    onRequest: (_handler: (request: ServerRequest) => boolean | void) => () => {},
    onResync: () => () => {},
    onState(handler) {
      stateHandlers.add(handler)
      handler(state)
      return () => { stateHandlers.delete(handler) }
    },
    setShownSessions: () => {},
    start: () => {
      state = { kind: 'open' } as ConnectionState
      for (const handler of [...stateHandlers]) handler(state)
    },
    stop: () => {},
    wake: () => {}
  } as Gateway
}

export const demoPlatform: StoresPlatform = {
  buildGateway: () => demoGateway(),
  randomId: () => Math.random().toString(36).slice(2),
  watchLifecycle: () => () => {}
}
