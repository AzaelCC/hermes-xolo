import type { AppApi } from '@xolo/data'
import { HermesError, type AuthState, type HostId, type Identity } from '@xolo/hermes-client/host'
import { createStore } from './store'

type SignInMethod = 'browser' | 'token'

interface AuthSnapshot {
  byHost: ReadonlyMap<HostId, AuthState>
  signingIn: ReadonlyMap<HostId, SignInMethod>
}

export function browserSignInHost(signingIn: AuthSnapshot['signingIn']): HostId | undefined {
  for (const [hostId, method] of signingIn) {
    if (method === 'browser') return hostId
  }
}

export function createAuthStore(api: AppApi) {
  const { getState, setState, subscribe } = createStore<AuthSnapshot>({
    byHost: new Map(),
    signingIn: new Map()
  })
  let browserFlow: Promise<void> | undefined

  function record(hostId: HostId, auth: AuthState): void {
    setState({ ...getState(), byHost: new Map(getState().byHost).set(hostId, auth) })
  }

  async function signIn(hostId: HostId, method: SignInMethod, run: () => Promise<Identity>): Promise<void> {
    const { signingIn } = getState()
    setState({ ...getState(), signingIn: new Map(signingIn).set(hostId, method) })
    try {
      const identity = await run()
      record(hostId, { kind: 'signedIn', identity })
    } catch (failure) {
      if (!(failure instanceof HermesError && failure.detail.kind === 'signInAborted')) throw failure
    } finally {
      if (method === 'browser') browserFlow = undefined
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
    signInWithBrowser(hostId: HostId, provider: string): Promise<void> {
      const { signingIn } = getState()
      // Browser flows across all hosts share the loopback receiver.
      if (signingIn.has(hostId) || browserSignInHost(signingIn) !== undefined) return Promise.resolve()
      browserFlow = signIn(hostId, 'browser', () => api.host(hostId).signInWithBrowser(provider))
      return browserFlow
    },
    async signInWithToken(hostId: HostId, token: string): Promise<void> {
      if (getState().signingIn.has(hostId)) return
      await signIn(hostId, 'token', () => api.host(hostId).signInWithToken(token))
    },
    async cancelSignIn(hostId: HostId): Promise<void> {
      if (getState().signingIn.get(hostId) !== 'browser') return
      const pending = browserFlow
      await api.host(hostId).cancelSignIn()
      // The desktop cancel reply can arrive before the original sign-in reply.
      await pending?.catch(() => { /* The sign-in caller handles failures. */ })
    }
  }
}
