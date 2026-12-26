import type { AppApi, HostSummary } from '@xolo/data'
import type { AuthState, HostApi, HostId, Provider } from '@xolo/hermes-client/host'
import { vi } from 'vitest'

export const testHost: HostSummary = {
  id: 'test-host',
  displayName: 'Test host',
  baseUrl: 'https://hermes.example.test',
  allowCleartext: false,
  headerNames: [],
  lastUsedAt: 0
}

export function fakeAppApi(initial: HostSummary[] = [testHost]) {
  let hosts = initial
  const changes = new Set<() => void>()
  const authChanges = new Set<(hostId: HostId, state: AuthState) => void>()

  function setHosts(next: HostSummary[]): void {
    hosts = next
    for (const emit of changes) emit()
  }

  function emitAuth(hostId: HostId, state: AuthState): void {
    for (const emit of authChanges) emit(hostId, state)
  }

  const host = {
    status: vi.fn<HostApi['status']>(),
    providers: vi.fn(async (): Promise<Provider[]> => [
      { name: 'basic', displayName: 'Password', supportsPassword: true }
    ]),
    authState: vi.fn(async (): Promise<AuthState> => ({ kind: 'signedOut' })),
    signInWithBrowser: vi.fn<HostApi['signInWithBrowser']>(),
    signInWithToken: vi.fn<HostApi['signInWithToken']>(),
    cancelSignIn: vi.fn<HostApi['cancelSignIn']>(),
    signOut: vi.fn<HostApi['signOut']>(),
    mintTicket: vi.fn<HostApi['mintTicket']>(),
    request: vi.fn<HostApi['request']>(),
    socketPrep: vi.fn<HostApi['socketPrep']>()
  }

  const api = {
    hosts: {
      list: vi.fn(async () => hosts),
      onChange(listener: () => void) {
        changes.add(listener)
        return () => { changes.delete(listener) }
      },
      add: vi.fn<AppApi['hosts']['add']>(async draft => {
        const added = { ...testHost, displayName: draft.displayName || 'New host', baseUrl: draft.baseUrl }
        setHosts([...hosts, added])
        return added.id
      }),
      update: vi.fn<AppApi['hosts']['update']>(),
      remove: vi.fn(async (id: HostId) => setHosts(hosts.filter(saved => saved.id !== id))),
      markUsed: vi.fn(async (_id: HostId) => {})
    },
    sessions: {
      cached: vi.fn<AppApi['sessions']['cached']>(async () => undefined),
      store: vi.fn<AppApi['sessions']['store']>(async () => {})
    },
    offline: {
      get: vi.fn<AppApi['offline']['get']>(async () => undefined),
      put: vi.fn<AppApi['offline']['put']>(async () => {}),
      touch: vi.fn<AppApi['offline']['touch']>(async () => {}),
      list: vi.fn<AppApi['offline']['list']>(async () => []),
      delete: vi.fn<AppApi['offline']['delete']>(async () => {})
    },
    drafts: {
      get: vi.fn<AppApi['drafts']['get']>(async () => undefined),
      set: vi.fn<AppApi['drafts']['set']>(async () => {}),
      delete: vi.fn<AppApi['drafts']['delete']>(async () => {})
    },
    host: (_hostId: HostId) => host,
    onAuthState(listener: (hostId: HostId, state: AuthState) => void) {
      authChanges.add(listener)
      return () => { authChanges.delete(listener) }
    },
    secretsPersist: vi.fn(async () => true),
    reset: vi.fn(async () => { setHosts([]) })
  } satisfies AppApi

  return { api, host, setHosts, emitAuth }
}
