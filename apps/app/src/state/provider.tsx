import type { AppApi } from '@xolo/data'
import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react'
import { createAuthStore } from './auth'
import { createHostsStore } from './hosts'

interface Stores {
  auth: ReturnType<typeof createAuthStore>
  hosts: ReturnType<typeof createHostsStore>
}

const StoresContext = createContext<Stores | null>(null)

export function StoresProvider({ api, children }: PropsWithChildren<{ api: AppApi }>) {
  const [stores] = useState(() => ({ auth: createAuthStore(api), hosts: createHostsStore(api) }))
  useEffect(() => {
    const stopHosts = stores.hosts.start()
    const stopAuth = stores.auth.start()
    return () => {
      stopAuth()
      stopHosts()
    }
  }, [stores])
  return <StoresContext.Provider value={stores}>{children}</StoresContext.Provider>
}

export function useStores(): Stores {
  const stores = useContext(StoresContext)
  if (!stores) throw new Error('Xolo stores are unavailable.')
  return stores
}
