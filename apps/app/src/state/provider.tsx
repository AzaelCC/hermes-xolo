import type { AppApi, HostSummary } from '@xolo/data'
import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react'
import { createAuthStore } from './auth'
import { createComposerDrafts } from './composer-draft'
import { createConnectionsStore } from './connections'
import { createForegroundStore } from './foreground'
import type { GatewayFactory } from './gateway'
import { createHostsStore } from './hosts'
import { createLifecycle, type Lifecycle } from './lifecycle'
import { createLiveStates } from './live-states'
import { createSessionStore } from './session'
import { createSessionActions, type SessionActions } from './session-actions'
import { createSessionListStore } from './session-list'

/** What the stores need from the platform: src/runtime/platform(.native).ts, or fakes in tests. */
export interface StoresPlatform {
  buildGateway: GatewayFactory
  randomId(): string
  /** Feeds the platform's lifecycle events (design 0002 §7.5) to `lifecycle`; returns a stop function. */
  watchLifecycle(lifecycle: Lifecycle): () => void
}

function createStores(api: AppApi, platform: StoresPlatform) {
  const connections = createConnectionsStore(api, platform.buildGateway)
  const sessionList = createSessionListStore(api, connections, { randomId: platform.randomId })
  const actions = new Map<string, { identity: string; bound: SessionActions }>()
  /** The actions bound to one host; the same object for the same host identity. */
  function sessionActions(host: HostSummary): SessionActions {
    const identity = JSON.stringify([host.displayName, host.profile ?? null])
    const cached = actions.get(host.id)
    if (cached?.identity === identity) return cached.bound
    const bound = createSessionActions(api, connections, sessionList, host, { randomId: platform.randomId })
    actions.set(host.id, { identity, bound })
    return bound
  }
  return {
    auth: createAuthStore(api),
    composerDrafts: createComposerDrafts(api.drafts),
    connections,
    foreground: createForegroundStore(),
    hosts: createHostsStore(api),
    liveStates: createLiveStates(connections),
    session: createSessionStore(connections, { randomId: platform.randomId }),
    sessionActions,
    sessionList
  }
}

type Stores = ReturnType<typeof createStores>

const StoresContext = createContext<Stores | null>(null)

export function StoresProvider({ api, platform, children }: PropsWithChildren<{ api: AppApi; platform: StoresPlatform }>) {
  const [stores] = useState(() => createStores(api, platform))
  useEffect(() => {
    const stopHosts = stores.hosts.start()
    const stopAuth = stores.auth.start()
    const stopConnections = stores.connections.start()
    const stopSession = stores.session.start()
    const stopLiveStates = stores.liveStates.start()
    const lifecycle = createLifecycle(stores.connections, {
      foreground(shown) {
        stores.liveStates.foreground(shown)
        stores.foreground.shown(shown)
      }
    })
    const stopWatching = platform.watchLifecycle(lifecycle)
    return () => {
      stopWatching()
      lifecycle.dispose()
      stopLiveStates()
      stopSession()
      stopConnections()
      stopAuth()
      stopHosts()
    }
  }, [stores, platform])
  return <StoresContext.Provider value={stores}>{children}</StoresContext.Provider>
}

export function useStores(): Stores {
  const stores = useContext(StoresContext)
  if (!stores) throw new Error('Xolo stores are unavailable.')
  return stores
}
