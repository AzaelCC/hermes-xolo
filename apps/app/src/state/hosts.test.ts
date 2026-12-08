import type { HostSummary } from '@xolo/data'
import { expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { createHostsStore } from './hosts'

it('publishes host changes and ignores an older read that finishes last', async () => {
  const { api, setHosts } = fakeAppApi()
  const firstRead = Promise.withResolvers<HostSummary[]>()
  api.hosts.list.mockReturnValueOnce(firstRead.promise)
  api.secretsPersist.mockResolvedValue(false)
  const store = createHostsStore(api)
  const notified = vi.fn()
  const unsubscribe = store.subscribe(notified)
  const stop = store.start()

  setHosts([])
  await Promise.resolve()
  expect(store.getState()).toEqual({ list: { kind: 'ready', hosts: [] }, secretsPersist: false })
  expect(notified).toHaveBeenCalled()
  firstRead.resolve([testHost])
  await firstRead.promise
  expect(store.getState().list).toEqual({ kind: 'ready', hosts: [] })

  stop()
  unsubscribe()
  setHosts([testHost])
  expect(api.hosts.list).toHaveBeenCalledTimes(2)
})
