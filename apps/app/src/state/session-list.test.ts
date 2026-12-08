import { expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { createConnectionsStore } from './connections'
import { createSessionListStore, readSessionList, SESSION_LIST_LIMIT } from './session-list'

function setup() {
  const fake = fakeAppApi()
  const platform = fakePlatform()
  const connections = createConnectionsStore(fake.api, platform.platform.buildGateway)
  connections.start()
  const list = createSessionListStore(fake.api, connections, { randomId: platform.platform.randomId, now: () => 5_000 })
  return { ...fake, platform, connections, list }
}

const cached = { schema: 1 as const, fetchedAt: 1, sessions: [{ sessionId: 'old', title: 'Cached', updatedAt: 1 }] }

it('shows the cached list first, then the host’s once connected, and caches it', async () => {
  const { api, list, platform } = setup()
  api.sessions.cached.mockResolvedValue(cached)
  list.show(testHost.id)
  const fake = platform.latest()
  await vi.waitFor(() => expect(list.getState()).toMatchObject({ rows: cached.sessions, source: 'cache' }))
  expect(fake.request).not.toHaveBeenCalled()

  fake.answer('session.list', () => ({
    sessions: [{ id: 'new', session_id: 'run-1', title: 'Fresh', preview: 'Hi', started_at: 1_700_000_000, last_active_at: 1_700_000_010 }]
  }))
  fake.open()
  await vi.waitFor(() => expect(list.getState().source).toBe('host'))

  expect(fake.request).toHaveBeenCalledExactlyOnceWith('session.list', { limit: SESSION_LIST_LIMIT })
  const rows = [{ sessionId: 'new', title: 'Fresh', preview: 'Hi', updatedAt: 1_700_000_010_000 }]
  expect(list.getState()).toMatchObject({ rows, refreshing: false, failed: false })
  expect(api.sessions.store).toHaveBeenCalledExactlyOnceWith(testHost.id, { schema: 1, fetchedAt: 5_000, sessions: rows })
})

it('refreshes live and saved sessions together on a gateway with scoped lists', async () => {
  const { api, list, platform } = setup()
  list.show(testHost.id)
  const fake = platform.latest()
  fake.answer('session.list', ({ scope }) => scope === 'stored'
    ? { scope, sessions: [] }
    : { scope: 'live', sessions: [{ id: 'active', started_at: 20 }] })
  fake.open()
  await list.refresh()

  // The gateway restarted. The finished conversation is now only in the stored list.
  fake.answer('session.list', ({ scope }) => scope === 'stored' ? {
    scope,
    sessions: [
      { id: 'finished', session_id: 'run-2', title: 'Saved conversation', started_at: 30 },
      { id: 'active', started_at: 10 }
    ]
  } : { scope: 'live', sessions: [{ id: 'active', title: 'Active conversation', started_at: 20 }] })
  fake.request.mockClear()
  await list.refresh()

  expect(fake.request.mock.calls).toEqual([
    ['session.list', { limit: SESSION_LIST_LIMIT }],
    ['session.list', { limit: SESSION_LIST_LIMIT, scope: 'stored' }]
  ])
  const rows = [
    { sessionId: 'finished', title: 'Saved conversation', updatedAt: 30_000 },
    { sessionId: 'active', title: 'Active conversation', updatedAt: 20_000 }
  ]
  expect(list.getState()).toMatchObject({ rows, source: 'host', refreshing: false, failed: false })
  expect(api.sessions.store).toHaveBeenLastCalledWith(testHost.id, { schema: 1, fetchedAt: 5_000, sessions: rows })
})

it('keeps the host’s answer over a cache read that finishes later', async () => {
  const { api, list, platform } = setup()
  const read = Promise.withResolvers<typeof cached>()
  api.sessions.cached.mockReturnValue(read.promise)
  list.show(testHost.id)
  const fake = platform.latest()
  fake.answer('session.list', () => ({ sessions: [] }))
  fake.open()
  await vi.waitFor(() => expect(list.getState().source).toBe('host'))
  read.resolve(cached)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(list.getState().rows).toEqual([])
})

it('refreshes an unscoped list and keeps the rows if the request fails', async () => {
  const { list, platform } = setup()
  list.show(testHost.id)
  const fake = platform.latest()
  fake.answer('session.list', () => ({ sessions: [{ id: 'a' }] }))
  fake.open()
  await list.refresh()

  fake.answer('session.list', () => { throw new Error('refused') })
  await list.refresh()
  expect(list.getState()).toMatchObject({ failed: true, refreshing: false, rows: [{ sessionId: 'a' }] })
  expect(fake.request.mock.calls).toEqual([
    ['session.list', { limit: SESSION_LIST_LIMIT }],
    ['session.list', { limit: SESSION_LIST_LIMIT }]
  ])
})

it('keeps the previous list and cache if the stored lookup fails on refresh', async () => {
  const { api, list, platform } = setup()
  list.show(testHost.id)
  const fake = platform.latest()
  fake.answer('session.list', ({ scope }) => scope === 'stored'
    ? { scope, sessions: [{ id: 'saved' }] }
    : { scope: 'live', sessions: [] })
  fake.open()
  await list.refresh()

  fake.answer('session.list', ({ scope }) => {
    if (scope === 'stored') throw new Error('refused')
    return { scope: 'live', sessions: [{ id: 'active' }] }
  })
  await list.refresh()
  expect(list.getState()).toMatchObject({ failed: true, refreshing: false, rows: [{ sessionId: 'saved' }] })
  expect(api.sessions.store).toHaveBeenCalledOnce()
})

it('creates a session without close_on_disconnect and returns its stored id', async () => {
  const { list, platform } = setup()
  list.show(testHost.id)
  const fake = platform.latest()
  fake.answer('session.list', () => ({ sessions: [] }))
  fake.answer('session.create', () => ({ session_id: 'run-1', stored_session_id: 'stored-1', messages: [] }))
  fake.open()

  await expect(list.create()).resolves.toBe('stored-1')
  expect(fake.request).toHaveBeenCalledWith('session.create', { source: 'gui', request_id: 'id-1' })
  fake.answer('session.create', () => ({}))
  await expect(list.create()).rejects.toThrow()
})

it('drops answers for a host no longer shown', async () => {
  const { list, platform } = setup()
  const hide = list.show(testHost.id)
  const fake = platform.latest()
  const answer = Promise.withResolvers<unknown>()
  fake.answer('session.list', () => answer.promise)
  fake.open()
  hide()
  answer.resolve({ sessions: [{ id: 'late' }] })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(list.getState()).toEqual({ refreshing: false, failed: false })
})

it('reads list rows defensively, in milliseconds', () => {
  expect(readSessionList({ sessions: [
    { id: 'a', title: ' ', preview: 'p', started_at: 1_700_000_000 },
    { id: 'b', started_at: 1_700_000_000_123 },
    { title: 'no id' },
    'junk'
  ] })).toEqual([
    { sessionId: 'a', title: undefined, preview: 'p', updatedAt: 1_700_000_000_000 },
    { sessionId: 'b', title: undefined, preview: undefined, updatedAt: 1_700_000_000_123 }
  ])
  expect(readSessionList(null)).toEqual([])
})
