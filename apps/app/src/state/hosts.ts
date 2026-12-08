import { DataError, type AppApi, type HostSummary } from '@xolo/data'
import { createStore } from './store'

type HostList =
  | { kind: 'loading' }
  | { kind: 'ready'; hosts: HostSummary[] }
  | { kind: 'unreadable' | 'newer' | 'unavailable' }

interface HostsState {
  list: HostList
  secretsPersist?: boolean
}

export function createHostsStore(api: AppApi) {
  const { getState, setState, subscribe } = createStore<HostsState>({ list: { kind: 'loading' } })
  let revision = 0

  async function refresh(): Promise<void> {
    const requested = ++revision
    let list: HostList
    try {
      list = { kind: 'ready', hosts: await api.hosts.list() }
    } catch (error) {
      list = { kind: error instanceof DataError && (error.kind === 'newer' || error.kind === 'unreadable')
        ? error.kind
        : 'unavailable' }
    }
    if (requested === revision) setState({ ...getState(), list })
  }

  return {
    getState,
    subscribe,
    start() {
      const stop = api.hosts.onChange(() => { void refresh() })
      let active = true
      void refresh()
      void api.secretsPersist().then(
        secretsPersist => { if (active) setState({ ...getState(), secretsPersist }) },
        () => {}
      )
      return () => {
        active = false
        ++revision
        stop()
      }
    },
    refresh,
    add: api.hosts.add,
    markUsed: api.hosts.markUsed,
    remove: api.hosts.remove,
    reset: api.reset
  }
}
