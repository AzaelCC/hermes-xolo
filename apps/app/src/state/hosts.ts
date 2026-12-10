import { DataError, type AppApi, type HostSummary } from '@xolo/data'
import { createStore } from './store'

/** Design 0002 §5.1: a stored header value is gone, so the host must be edited before it can run. */
export function isMissingSecret(error: unknown): boolean {
  return error instanceof DataError && error.kind === 'missingSecret'
}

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
    update: api.hosts.update,
    markUsed: api.hosts.markUsed,
    remove: api.hosts.remove,
    reset: api.reset
  }
}
