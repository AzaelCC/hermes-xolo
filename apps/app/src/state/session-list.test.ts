import { afterEach, expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { createConnectionsStore } from './connections'
import { createSessionListStore, SESSION_LIVE_LIMIT, SESSION_PAGE_SIZE } from './session-list'

afterEach(() => { vi.useRealTimers() })

function setup() {
  const fake = fakeAppApi()
  const platform = fakePlatform()
  const connections = createConnectionsStore(fake.api, platform.platform.buildGateway)
  connections.start()
  const list = createSessionListStore(fake.api, connections, { randomId: platform.platform.randomId, now: () => 5_000 })
  return { ...fake, platform, connections, list }
}

const row = (sessionId: string, lastActiveAt: number, title = 'Untitled session') => ({
  sessionId, title, untitled: title === 'Untitled session', lastActiveAt, messageCount: 0, archived: false
})
const cached = {
  schema: 2 as const, fetchedAt: 1, archived: [],
  sessions: [{ sessionId: 'old', title: 'Cached', lastActiveAt: 1, messageCount: 0, archived: false }]
}
const LIVE = { limit: SESSION_LIVE_LIMIT, picker: true }
const STORED = { limit: SESSION_PAGE_SIZE, picker: true, scope: 'stored' }

/** A stored feed of `count` rows, newest first, `s0` the newest, paged by offset. */
function feed(count: number, gone: ReadonlySet<string> = new Set()) {
  return ({ scope, cursor, limit }: Record<string, unknown>) => {
    if (scope !== 'stored') return { scope: 'live', sessions: [] }
    const all = Array.from({ length: count }, (_, index) => ({ id: `s${index}`, last_active_at: 10_000 - index }))
      .filter(entry => !gone.has(entry.id))
    const from = typeof cursor === 'string' ? Number(cursor) : 0
    const end = from + Number(limit)
    return { scope, sessions: all.slice(from, end), next_cursor: end < all.length ? String(end) : null }
  }
}

const ids = (list: ReturnType<typeof setup>['list']) => list.getState().rows?.map(entry => entry.sessionId) ?? []
const range = (end: number) => Array.from({ length: end }, (_, index) => `s${index}`)

async function shownFeed(count: number) {
  const fixture = setup()
  fixture.list.show(testHost.id)
  const fake = fixture.platform.latest()
  fake.answer('session.list', feed(count))
  fake.open()
  await vi.waitFor(() => expect(fixture.list.getState().source).toBe('host'))
  await vi.waitFor(() => expect(fixture.list.getState().refreshing).toBe(false))
  fake.request.mockClear()
  return { ...fixture, fake }
}

it('shows the cached list first, then the host’s once connected, and caches it', async () => {
  const { api, list, platform } = setup()
  api.sessions.cached.mockResolvedValue(cached)
  list.show(testHost.id)
  const fake = platform.latest()
  await vi.waitFor(() => expect(list.getState()).toMatchObject({
    rows: [row('old', 1, 'Cached')].map(entry => ({ ...entry, untitled: false })), source: 'cache'
  }))
  expect(fake.request).not.toHaveBeenCalled()

  fake.answer('session.list', () => ({
    sessions: [{ id: 'new', session_id: 'run-1', title: 'Fresh', preview: 'Hi', started_at: 1_700_000_000, last_active_at: 1_700_000_010 }]
  }))
  fake.open()
  await vi.waitFor(() => expect(list.getState().source).toBe('host'))

  expect(fake.request).toHaveBeenCalledExactlyOnceWith('session.list', LIVE)
  // The cached row stays gone: an answer without a scope is the whole list.
  const rows = [{ ...row('new', 1_700_000_010_000, 'Fresh'), preview: 'Hi' }]
  expect(list.getState()).toMatchObject({ rows, refreshing: false, failed: false })
  expect(api.sessions.store).toHaveBeenCalledExactlyOnceWith(testHost.id, {
    schema: 2, fetchedAt: 5_000, sessions: rows, archived: []
  })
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

  expect(fake.request.mock.calls).toEqual([['session.list', LIVE], ['session.list', STORED]])
  // The live row wins over the stored one with its id.
  const rows = [row('finished', 30_000, 'Saved conversation'), row('active', 20_000, 'Active conversation')]
  expect(list.getState()).toMatchObject({ rows, source: 'host', refreshing: false, failed: false })
  expect(api.sessions.store).toHaveBeenLastCalledWith(testHost.id, {
    schema: 2, fetchedAt: 5_000, sessions: rows, archived: []
  })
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
  expect(fake.request.mock.calls).toEqual([['session.list', LIVE], ['session.list', LIVE]])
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
  expect(list.getState()).toEqual({ refreshing: false, failed: false, loadingMore: false, moreFailed: false })
})

it('passes the host’s profile on every call', async () => {
  const { list, platform } = setup()
  list.show(testHost.id, 'work')
  const fake = platform.latest()
  fake.answer('session.list', feed(60))
  fake.answer('session.create', () => ({ session_id: 'r', stored_session_id: 'n', messages: [] }))
  fake.open()
  await vi.waitFor(() => expect(list.getState().rows).toHaveLength(50))
  list.reach('s49')
  await vi.waitFor(() => expect(list.getState().rows).toHaveLength(60))
  await list.create()
  expect(fake.request.mock.calls.every(([, params]) => params?.profile === 'work')).toBe(true)
})

it('loads the next page once a row within 10 of the end is on screen, until the cursor ends', async () => {
  const { list, fake, api } = await shownFeed(120)
  expect(ids(list)).toEqual(range(50))

  list.reach('s38')
  expect(fake.request).not.toHaveBeenCalled()
  list.reach('s39')
  expect(list.getState().loadingMore).toBe(true)
  // One page at a time.
  list.reach('s49')
  await vi.waitFor(() => expect(list.getState().loadingMore).toBe(false))
  expect(fake.request).toHaveBeenCalledExactlyOnceWith('session.list', { ...STORED, cursor: '50' })
  expect(ids(list)).toEqual(range(100))

  list.reach('s99')
  await vi.waitFor(() => expect(ids(list)).toEqual(range(120)))
  list.reach('s119')
  expect(fake.request).toHaveBeenCalledTimes(2)
  expect(list.getState().loadingMore).toBe(false)
  // The cache keeps the first 100 rows.
  expect(api.sessions.store.mock.lastCall?.[1].sessions).toHaveLength(100)
})

it('keeps the rows above a failed page and asks again on Retry only', async () => {
  const { list, fake } = await shownFeed(120)
  fake.answer('session.list', () => { throw new Error('refused') })
  list.reach('s49')
  await vi.waitFor(() => expect(list.getState().moreFailed).toBe(true))
  expect(ids(list)).toEqual(range(50))
  expect(list.getState()).toMatchObject({ loadingMore: false, failed: false })

  list.reach('s48')
  expect(fake.request).toHaveBeenCalledOnce()

  fake.answer('session.list', feed(120))
  await list.retryMore()
  expect(ids(list)).toEqual(range(100))
  expect(list.getState().moreFailed).toBe(false)
})

it('drops a page asked for before a newer reload', async () => {
  const { list, fake } = await shownFeed(120)
  const late = Promise.withResolvers<unknown>()
  let held = false
  fake.answer('session.list', params => {
    if (!params.cursor || held) return feed(120)(params)
    held = true
    return late.promise
  })
  list.reach('s49')
  // The reload asks for the page again itself: the row is still on screen.
  await list.refresh()
  await vi.waitFor(() => expect(ids(list)).toHaveLength(100))
  vi.useFakeTimers()
  late.resolve({ scope: 'stored', sessions: [{ id: 'stale', last_active_at: 1 }], next_cursor: null })
  // Runs every pending microtask, so the store has handled the answer.
  await vi.advanceTimersByTimeAsync(0)
  expect(ids(list)).not.toContain('stale')
})

it('drops a page for a host no longer shown', async () => {
  const { list, fake, api } = await shownFeed(120)
  const late = Promise.withResolvers<unknown>()
  fake.answer('session.list', () => late.promise)
  list.reach('s49')
  list.show('another-host')
  api.sessions.store.mockClear()
  vi.useFakeTimers()
  late.resolve({ scope: 'stored', sessions: [{ id: 'stale' }], next_cursor: null })
  await vi.advanceTimersByTimeAsync(0)
  expect(list.getState()).toMatchObject({ hostId: 'another-host', loadingMore: false })
  expect(list.getState().rows).toBeUndefined()
  // Nor is the old host's cache written with it.
  expect(api.sessions.store).not.toHaveBeenCalled()
})

it('keeps loaded rows past a reload until a page covers them again', async () => {
  const { list, fake } = await shownFeed(120)
  list.reach('s49')
  await vi.waitFor(() => expect(ids(list)).toHaveLength(100))
  list.reach('s0')

  // s1 and s60 were deleted on the host.
  fake.answer('session.list', feed(120, new Set(['s1', 's60'])))
  await list.refresh()
  expect(ids(list)).toContain('s60')
  expect(ids(list)).not.toContain('s1')
  expect(ids(list)).toHaveLength(99)

  list.reach('s45')
  await vi.waitFor(() => expect(ids(list)).not.toContain('s60'))
  list.reach('s101')
  await vi.waitFor(() => expect(ids(list)).toHaveLength(118))
})

it('covers the rows on screen again after a reload, page by page', async () => {
  const { list, fake } = await shownFeed(160)
  list.reach('s49')
  await vi.waitFor(() => expect(ids(list)).toHaveLength(100))
  list.reach('s99')
  await vi.waitFor(() => expect(ids(list)).toHaveLength(150))

  fake.answer('session.list', feed(160, new Set(['s120'])))
  list.reach('s140')
  await list.refresh()
  await vi.waitFor(() => expect(ids(list)).not.toContain('s120'))
})

it('does not ask for a page while the connection is down', async () => {
  const { list, fake } = await shownFeed(120)
  fake.drop()
  list.reach('s49')
  expect(fake.request).not.toHaveBeenCalled()
  expect(list.getState()).toMatchObject({ loadingMore: false, moreFailed: false })
})

it('ignores row updates meant for another host’s list', async () => {
  const { api, list, platform } = setup()
  api.sessions.cached.mockImplementation(async hostId => hostId === 'another-host'
    ? { schema: 2, fetchedAt: 1, archived: [], sessions: [row('other-row', 10)] }
    : undefined)
  list.show(testHost.id)
  const fake = platform.latest()
  fake.answer('session.list', () => ({ sessions: [{ id: 'row-a', title: 'A', last_active_at: 10 }] }))
  fake.open()
  await vi.waitFor(() => expect(list.getState().source).toBe('host'))
  await vi.waitFor(() => expect(list.getState().refreshing).toBe(false))

  list.show('another-host')
  await vi.waitFor(() => expect(list.getState().source).toBe('cache'))
  const before = list.getState().rows
  expect(before).toEqual([row('other-row', 10)])

  list.applyRow(testHost.id, row('renamed', 20))
  expect(list.getState().rows).toEqual(before)
  list.removeRow(testHost.id, 'other-row')
  expect(list.getState().rows).toEqual(before)
})
