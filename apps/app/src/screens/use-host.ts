import type { HostSummary } from '@xolo/data'
import { useSyncExternalStore } from 'react'
import { useStores } from '../state/provider'

/** The saved host a route names: undefined while loading, null when there is none. */
export function useHost(hostId: string | undefined): HostSummary | null | undefined {
  const { hosts } = useStores()
  const { list } = useSyncExternalStore(hosts.subscribe, hosts.getState)
  if (list.kind === 'loading') return undefined
  return (list.kind === 'ready' && list.hosts.find(saved => saved.id === hostId)) || null
}
