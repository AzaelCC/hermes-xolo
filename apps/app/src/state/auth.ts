import type { AppApi } from '@xolo/data'
import type { AuthState, HostId, Identity } from '@xolo/hermes-client/host'
import { createStore } from './store'

type SignInMethod = 'browser' | 'token'

interface AuthSnapshot {
  byHost: ReadonlyMap<HostId, AuthState>
  signingIn: ReadonlyMap<HostId, SignInMethod>
}

export function browserSignInInProgress(signingIn: AuthSnapshot['signingIn']): boolean {
  return Array.from(signingIn.values()).includes('browser')
}

export function createAuthStore(api: AppApi) {
  const { getState, setState, subscribe } = createStore<AuthSnapshot>({
    byHost: new Map(),
    signingIn: new Map()
  })

  function record(hostId: HostId, auth: AuthState): void {
    setState({ ...getState(), byHost: new Map(getState().byHost).set(hostId, auth) })
  }

  async function signIn(hostId: HostId, method: SignInMethod, run: () => Promise<Identity>): Promise<void> {
    const { signingIn } = getState()
    // Each host accepts one flow at a time. Browser flows also share the platform's loopback receiver.
    if (signingIn.has(hostId) || (method === 'browser' && browserSignInInProgress(signingIn))) return
    setState({ ...getState(), signingIn: new Map(signingIn).set(hostId, method) })
    try {
      const identity = await run()
      record(hostId, { kind: 'signedIn', identity })
    } finally {
      const remaining = new Map(getState().signingIn)
      remaining.delete(hostId)
      setState({ ...getState(), signingIn: remaining })
    }
  }

  return {
    getState,
    subscribe,
    start: () => api.onAuthState(record),
    async load(hostId: HostId): Promise<void> {
      const previous = getState().byHost.get(hostId)
      const auth = await api.host(hostId).authState()
      // A sign-in or expiry event can arrive before this IPC read completes.
      if (getState().byHost.get(hostId) === previous) record(hostId, auth)
    },
    providers: (hostId: HostId) => api.host(hostId).providers(),
    signInWithBrowser: (hostId: HostId, provider: string) =>
      signIn(hostId, 'browser', () => api.host(hostId).signInWithBrowser(provider)),
    signInWithToken: (hostId: HostId, token: string) =>
      signIn(hostId, 'token', () => api.host(hostId).signInWithToken(token))
  }
}
