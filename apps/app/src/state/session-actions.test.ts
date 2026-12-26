import type { HostSummary, SessionRow } from '@xolo/data'
import { HermesError } from '@xolo/hermes-client/host'
import { expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { createConnectionsStore } from './connections'
import { createSessionActions, type ActionRefusal, type SessionActions } from './session-actions'
import { createSessionListStore } from './session-list'

const NOW = 1_700_000_000_000
const TYPED_TITLE = 'Typed secret title 42'
const SECRET_SESSION_TITLE = 'Secret session title'

const OTHER_HOST: HostSummary = {
  ...testHost,
  id: 'other-host',
  displayName: 'Other host',
  baseUrl: 'https://other.example.test'
}

const ROW: SessionRow = {
  sessionId: 's1',
  title: 'Old title',
  untitled: false,
  preview: 'First message',
  lastActiveAt: NOW,
  messageCount: 3,
  archived: false
}

type Recorded = { method: string; path: string; body?: unknown }

function rawRows(rows: SessionRow[]) {
  return rows.map(row => ({
    id: row.sessionId,
    title: row.untitled ? '' : row.title,
    ...(row.preview === undefined ? {} : { preview: row.preview }),
    last_active_at: row.lastActiveAt / 1000,
    message_count: row.messageCount,
    archived: row.archived
  }))
}

function serve(
  fake: ReturnType<typeof fakeAppApi>,
  calls: Recorded[],
  handler: (call: Recorded) => unknown
) {
  fake.host.request.mockImplementation(async (method, path, body) => {
    const call: Recorded = { method, path, body }
    calls.push(call)
    return handler(call)
  })
}

const snapshot = (sessionId = 's1', revision = 4, generation = 7) => ({
  session_id: sessionId,
  exists: true,
  runtime_revision: revision,
  runtime_generation: generation,
  project_id: null
})

const missingSnapshot = (sessionId = 's1') => ({
  session_id: sessionId,
  exists: false,
  runtime_revision: 0,
  runtime_generation: null,
  project_id: null
})

async function setup(options: {
  host?: HostSummary
  hosts?: HostSummary[]
  rows?: SessionRow[]
  randomIds?: string[]
  now?: () => number
} = {}) {
  const host = options.host ?? testHost
  const fake = fakeAppApi(options.hosts ?? [host])
  const platform = fakePlatform()
  const connections = createConnectionsStore(fake.api, platform.platform.buildGateway)
  connections.start()
  const list = createSessionListStore(fake.api, connections, {
    randomId: platform.platform.randomId,
    now: () => 5_000
  })
  const hideList = list.show(host.id)
  const gateway = platform.latest()
  const rows = options.rows ?? [{ ...ROW }]
  gateway.answer('session.list', () => ({ sessions: rawRows(rows) }))
  gateway.open()
  await vi.waitFor(() => expect(list.getState().source).toBe('host'))
  await vi.waitFor(() => expect(list.getState().refreshing).toBe(false))
  const ids = [...(options.randomIds ?? ['req-1', 'req-2', 'req-3'])]
  const randomId = vi.fn(() => ids.shift() ?? 'req-end')
  const actions = createSessionActions(fake.api, connections, list, host, {
    randomId,
    now: options.now ?? (() => NOW)
  })
  return { fake, host, connections, list, gateway, actions, randomId, platform, hideList }
}

it('renames with the fence fields and applies the row the host returned', async () => {
  const { fake, list, actions, randomId } = await setup({ randomIds: ['req-rename'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => call.method === 'GET'
    ? snapshot()
    : { ok: true, session_id: 's1', revision: 5, execution_generation: 7, operation: 'sidebar', title: 'Host title' })

  const outcome = await actions.rename('s1', 'Typed title')

  expect(calls).toEqual([
    { method: 'GET', path: '/api/sessions/s1/mutation-snapshot', body: undefined },
    {
      method: 'PATCH',
      path: '/api/sessions/s1',
      body: { title: 'Typed title', request_id: 'req-rename', expected_revision: 4 }
    }
  ])
  expect(randomId).toHaveBeenCalledOnce()
  expect(outcome).toEqual({ ok: true, row: { ...ROW, title: 'Host title' } })
  expect(list.getState().rows).toEqual([{ ...ROW, title: 'Host title' }])
})

it('archives with the fence fields and moves the row out of the main list', async () => {
  const { fake, list, actions } = await setup({ randomIds: ['req-archive'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => call.method === 'GET'
    ? snapshot()
    : { ok: true, session_id: 's1', revision: 5, execution_generation: 7, operation: 'sidebar', archived: true })

  const outcome = await actions.setArchived('s1', true)

  expect(calls).toEqual([
    { method: 'GET', path: '/api/sessions/s1/mutation-snapshot', body: undefined },
    {
      method: 'PATCH',
      path: '/api/sessions/s1',
      body: { archived: true, request_id: 'req-archive', expected_revision: 4 }
    }
  ])
  expect(outcome).toEqual({ ok: true, row: { ...ROW, archived: true } })
  expect(list.getState().rows).toEqual([])
})

it('unarchives with the fence fields and keeps the row in the main list', async () => {
  const { fake, list, actions } = await setup({ randomIds: ['req-unarchive'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => call.method === 'GET'
    ? snapshot()
    : { ok: true, session_id: 's1', revision: 5, execution_generation: 7, operation: 'sidebar', archived: false })

  const outcome = await actions.setArchived('s1', false)

  expect(calls).toEqual([
    { method: 'GET', path: '/api/sessions/s1/mutation-snapshot', body: undefined },
    {
      method: 'PATCH',
      path: '/api/sessions/s1',
      body: { archived: false, request_id: 'req-unarchive', expected_revision: 4 }
    }
  ])
  expect(outcome).toEqual({ ok: true, row: { ...ROW, archived: false } })
  expect(list.getState().rows).toEqual([{ ...ROW, archived: false }])
})

it.each<{
  name: string
  answer: Record<string, unknown>
  real: SessionRow
  run: (actions: SessionActions) => Promise<unknown>
}>([
  {
    name: 'rename',
    answer: { ok: true, session_id: 's1', revision: 5, execution_generation: 7, operation: 'sidebar', title: 'Host title' },
    real: { ...ROW, title: 'Host title' },
    run: actions => actions.rename('s1', 'Typed title')
  },
  {
    name: 'unarchive',
    answer: { ok: true, session_id: 's1', revision: 5, execution_generation: 7, operation: 'sidebar', archived: false },
    real: { ...ROW, archived: false },
    run: actions => actions.setArchived('s1', false)
  }
])('returns ok without inventing a row when $name finds no row, and refreshes the host’s list', async ({ answer, real, run }) => {
  const other: SessionRow = { ...ROW, sessionId: 'other', lastActiveAt: NOW - 1_000 }
  const { fake, list, gateway, actions } = await setup({ rows: [other], randomIds: ['req-missing'] })
  const refreshed = Promise.withResolvers<unknown>()
  gateway.answer('session.list', () => refreshed.promise)
  gateway.request.mockClear()
  const calls: Recorded[] = []
  serve(fake, calls, call => call.method === 'GET' ? snapshot('s1') : answer)

  const outcome = await run(actions)

  expect(outcome).toEqual({ ok: true })
  expect(gateway.request).toHaveBeenCalledExactlyOnceWith('session.list', { limit: 200, picker: true })
  // The made-up row never reaches the list while the host's real row is on its way.
  expect(list.getState().rows).toEqual([other])

  refreshed.resolve({ sessions: rawRows([real, other]) })
  await vi.waitFor(() => expect(list.getState().rows).toEqual([real, other]))
  await vi.waitFor(() => expect(list.getState().refreshing).toBe(false))
})

it('deletes with expected_generation in the query and removes the row', async () => {
  const { fake, list, actions } = await setup({ randomIds: ['req-delete'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => call.method === 'GET'
    ? snapshot()
    : { ok: true, session_id: 's1', deleted_ids: ['s1'], operation: 'delete' })

  const outcome = await actions.delete('s1')

  expect(calls).toEqual([
    { method: 'GET', path: '/api/sessions/s1/mutation-snapshot', body: undefined },
    {
      method: 'DELETE',
      path: '/api/sessions/s1?request_id=req-delete&expected_revision=4&expected_generation=7',
      body: undefined
    }
  ])
  expect(outcome).toEqual({ ok: true })
  expect(list.getState().rows).toEqual([])
})

it('counts already_absent as deleted and removes the row', async () => {
  const { fake, list, actions } = await setup({ randomIds: ['req-absent'] })
  serve(fake, [], call => call.method === 'GET'
    ? snapshot()
    : { ok: true, already_absent: true })

  await expect(actions.delete('s1')).resolves.toEqual({ ok: true })
  expect(list.getState().rows).toEqual([])
})

it('retries a revision_conflict once from a fresh snapshot with a new request_id', async () => {
  const { fake, list, actions } = await setup({ randomIds: ['req-first', 'req-second'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => {
    if (call.method === 'GET') {
      return snapshot('s1', calls.length === 1 ? 1 : 3, 7)
    }
    if (calls.length === 2) {
      throw new HermesError({ kind: 'unexpected', status: 409, code: 'revision_conflict' })
    }
    return { ok: true, session_id: 's1', revision: 4, execution_generation: 7, operation: 'sidebar', title: 'Second try' }
  })

  const outcome = await actions.rename('s1', 'First try')

  expect(calls).toHaveLength(4)
  expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/sessions/s1/mutation-snapshot' })
  expect(calls[1]).toMatchObject({
    method: 'PATCH',
    body: { title: 'First try', request_id: 'req-first', expected_revision: 1 }
  })
  expect(calls[2]).toMatchObject({ method: 'GET', path: '/api/sessions/s1/mutation-snapshot' })
  expect(calls[3]).toMatchObject({
    method: 'PATCH',
    body: { title: 'First try', request_id: 'req-second', expected_revision: 3 }
  })
  expect(outcome).toEqual({ ok: true, row: { ...ROW, title: 'Second try' } })
  expect(list.getState().rows).toEqual([{ ...ROW, title: 'Second try' }])
})

it('retries a stale_generation delete once with the generation from a fresh snapshot', async () => {
  const { fake, list, actions } = await setup({ randomIds: ['req-del-1', 'req-del-2'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => {
    if (call.method === 'GET') return snapshot('s1', 1, calls.length === 3 ? 1 : 2)
    if (calls.length === 2) {
      throw new HermesError({ kind: 'unexpected', status: 409, code: 'stale_generation' })
    }
    return { ok: true, session_id: 's1', operation: 'delete', deleted_ids: ['s1'] }
  })

  const outcome = await actions.delete('s1')

  expect(calls.map(call => call.path)).toEqual([
    '/api/sessions/s1/mutation-snapshot',
    '/api/sessions/s1?request_id=req-del-1&expected_revision=1&expected_generation=2',
    '/api/sessions/s1/mutation-snapshot',
    '/api/sessions/s1?request_id=req-del-2&expected_revision=1&expected_generation=1'
  ])
  expect(outcome).toEqual({ ok: true })
  expect(list.getState().rows).toEqual([])
})

it('fails after a second conflict and does not retry again', async () => {
  const { fake, list, actions } = await setup({ randomIds: ['req-conflict-1', 'req-conflict-2'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => {
    if (call.method === 'GET') return snapshot('s1', calls.length, 7)
    throw new HermesError({
      kind: 'unexpected',
      status: 409,
      code: calls.length === 2 ? 'revision_conflict' : 'stale_generation'
    })
  })

  const outcome = await actions.rename('s1', TYPED_TITLE)

  expect(calls).toHaveLength(4)
  expect(calls.filter(call => call.method === 'PATCH').map(call => (call.body as { request_id: string }).request_id))
    .toEqual(['req-conflict-1', 'req-conflict-2'])
  expect(outcome).toEqual({ ok: false, reason: 'failed', message: "Couldn't rename it. Try again." })
  expect(outcome.ok === false && outcome.message).not.toContain(TYPED_TITLE)
  expect(list.getState().rows).toEqual([{ ...ROW }])
})

it('does not apply a pending rename to a list that switched hosts', async () => {
  const { fake, list, actions, platform, hideList } = await setup({ hosts: [testHost, OTHER_HOST] })
  const pending = Promise.withResolvers<unknown>()
  const calls: Recorded[] = []
  serve(fake, calls, call => call.method === 'GET' ? snapshot() : pending.promise)

  const running = actions.rename('s1', 'Typed title')
  await vi.waitFor(() => expect(calls.some(call => call.method === 'PATCH')).toBe(true))

  hideList()
  list.show(OTHER_HOST.id)
  const otherGateway = platform.latest()
  const otherRow: SessionRow = { ...ROW, title: 'Other host row', lastActiveAt: NOW - 5 }
  otherGateway.answer('session.list', () => ({ sessions: rawRows([otherRow]) }))
  otherGateway.open()
  await vi.waitFor(() => expect(list.getState().hostId).toBe(OTHER_HOST.id))
  await vi.waitFor(() => expect(list.getState().source).toBe('host'))
  await vi.waitFor(() => expect(list.getState().refreshing).toBe(false))
  expect(list.getState().rows).toEqual([otherRow])
  otherGateway.request.mockClear()
  fake.api.sessions.store.mockClear()

  pending.resolve({
    ok: true, session_id: 's1', revision: 5, execution_generation: 7, operation: 'sidebar', title: 'Host title'
  })
  await expect(running).resolves.toEqual({ ok: true })
  expect(list.getState().rows).toEqual([otherRow])
  expect(otherGateway.request).not.toHaveBeenCalled()
  expect(fake.api.sessions.store).not.toHaveBeenCalled()
})

it('does not remove a row from a list that switched hosts while a delete was pending', async () => {
  const { fake, list, actions, platform, hideList } = await setup({ hosts: [testHost, OTHER_HOST] })
  const pending = Promise.withResolvers<unknown>()
  const calls: Recorded[] = []
  serve(fake, calls, call => call.method === 'GET' ? snapshot() : pending.promise)

  const running = actions.delete('s1')
  await vi.waitFor(() => expect(calls.some(call => call.method === 'DELETE')).toBe(true))

  hideList()
  list.show(OTHER_HOST.id)
  const otherGateway = platform.latest()
  const otherRow: SessionRow = { ...ROW, title: 'Other host row' }
  otherGateway.answer('session.list', () => ({ sessions: rawRows([otherRow]) }))
  otherGateway.open()
  await vi.waitFor(() => expect(list.getState().hostId).toBe(OTHER_HOST.id))
  await vi.waitFor(() => expect(list.getState().source).toBe('host'))
  await vi.waitFor(() => expect(list.getState().refreshing).toBe(false))

  pending.resolve({ ok: true, session_id: 's1', operation: 'delete', deleted_ids: ['s1'] })
  await expect(running).resolves.toEqual({ ok: true })
  expect(list.getState().rows).toEqual([otherRow])
})

it('does not use another host’s loaded list as the connection bar’s loaded flag', async () => {
  const { list, gateway, actions, platform, hideList, connections } = await setup({
    hosts: [testHost, OTHER_HOST],
    now: () => Date.now()
  })
  const held = connections.acquire(testHost.id)
  hideList()
  list.show(OTHER_HOST.id)
  const otherGateway = platform.latest()
  otherGateway.answer('session.list', () => ({ sessions: rawRows([ROW]) }))
  otherGateway.open()
  await vi.waitFor(() => expect(list.getState().hostId).toBe(OTHER_HOST.id))
  await vi.waitFor(() => expect(list.getState().source).toBe('host'))
  await vi.waitFor(() => expect(list.getState().refreshing).toBe(false))

  gateway.setState({ kind: 'connecting', attempt: 1 })
  const outcome = await actions.rename('s1', TYPED_TITLE)

  expect(outcome).toEqual({ ok: false, reason: 'offline', message: 'Offline.' })
  held.release()
})

it('passes the host’s profile on the snapshot, PATCH and DELETE calls', async () => {
  const host: HostSummary = { ...testHost, profile: 'work' }
  const { fake, actions } = await setup({ host, randomIds: ['req-profile-1', 'req-profile-2'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => {
    if (call.method === 'GET') return snapshot()
    if (call.method === 'PATCH') {
      return { ok: true, session_id: 's1', revision: 5, execution_generation: 7, operation: 'sidebar', title: 'Named' }
    }
    return { ok: true, session_id: 's1', operation: 'delete', deleted_ids: ['s1'] }
  })

  await actions.rename('s1', 'Named')
  expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/sessions/s1/mutation-snapshot?profile=work' })
  expect(calls[1]).toMatchObject({
    method: 'PATCH',
    body: { title: 'Named', request_id: 'req-profile-1', expected_revision: 4, profile: 'work' }
  })

  calls.length = 0
  await actions.delete('s1')
  expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/sessions/s1/mutation-snapshot?profile=work' })
  expect(calls[1]).toMatchObject({
    method: 'DELETE',
    path: '/api/sessions/s1?request_id=req-profile-2&expected_revision=4&expected_generation=7&profile=work'
  })
})

it('maps a missing snapshot to notFound, removes the row, and sends no edit', async () => {
  const { fake, list, actions } = await setup()
  const calls: Recorded[] = []
  serve(fake, calls, () => missingSnapshot())

  const outcome = await actions.rename('s1', TYPED_TITLE)

  expect(calls).toEqual([{ method: 'GET', path: '/api/sessions/s1/mutation-snapshot', body: undefined }])
  expect(outcome).toEqual({
    ok: false,
    reason: 'notFound',
    message: 'This session is no longer on Test host.'
  })
  expect(list.getState().rows).toEqual([])
})

it.each<{ name: string; verb: 'rename' | 'archive' | 'delete'; error: HermesError; reason: ActionRefusal; message: string }>([
  {
    name: '409 session_busy on rename',
    verb: 'rename',
    error: new HermesError({ kind: 'unexpected', status: 409, code: 'session_busy' }),
    reason: 'busy',
    message: "Test host didn't rename it: the session is running. Stop it, then try again."
  },
  {
    name: '409 session_busy on archive',
    verb: 'archive',
    error: new HermesError({ kind: 'unexpected', status: 409, code: 'session_busy' }),
    reason: 'busy',
    message: "Test host didn't archive it: the session is running. Stop it, then try again."
  },
  {
    name: '409 session_busy on delete',
    verb: 'delete',
    error: new HermesError({ kind: 'unexpected', status: 409, code: 'session_busy' }),
    reason: 'busy',
    message: "Test host didn't delete it: the session is running. Stop it, then try again."
  },
  {
    name: '409 unknown_execution on delete',
    verb: 'delete',
    error: new HermesError({ kind: 'unexpected', status: 409, code: 'unknown_execution' }),
    reason: 'busy',
    message: "Test host didn't delete it: the session is running. Stop it, then try again."
  },
  {
    name: '404 not_found',
    verb: 'rename',
    error: new HermesError({ kind: 'unexpected', status: 404, code: 'not_found' }),
    reason: 'notFound',
    message: 'This session is no longer on Test host.'
  },
  {
    name: '403 permission_denied',
    verb: 'archive',
    error: new HermesError({ kind: 'unexpected', status: 403, code: 'permission_denied' }),
    reason: 'denied',
    message: "Test host doesn't let you change this session."
  },
  {
    name: '403 profile_mismatch',
    verb: 'delete',
    error: new HermesError({ kind: 'unexpected', status: 403, code: 'profile_mismatch' }),
    reason: 'denied',
    message: "Test host doesn't let you change this session."
  },
  {
    name: '503 runtime_draining',
    verb: 'rename',
    error: new HermesError({ kind: 'server', status: 503, code: 'runtime_draining' }),
    reason: 'unavailable',
    message: 'Test host is busy. Try again in a moment.'
  },
  {
    name: '503 storage_unavailable',
    verb: 'delete',
    error: new HermesError({ kind: 'server', status: 503, code: 'storage_unavailable' }),
    reason: 'unavailable',
    message: 'Test host is busy. Try again in a moment.'
  },
  {
    name: '400 invalid_params',
    verb: 'rename',
    error: new HermesError({ kind: 'unexpected', status: 400, code: 'invalid_params' }),
    reason: 'invalid',
    message: "Test host didn't accept that title."
  },
  {
    name: '400 with a prose detail',
    verb: 'rename',
    error: new HermesError({ kind: 'unexpected', status: 400, code: TYPED_TITLE }),
    reason: 'invalid',
    message: "Test host didn't accept that title."
  },
  {
    name: '422',
    verb: 'rename',
    error: new HermesError({ kind: 'unexpected', status: 422 }),
    reason: 'invalid',
    message: "Test host didn't accept that title."
  },
  {
    name: 'anything else: 500 on rename',
    verb: 'rename',
    error: new HermesError({ kind: 'server', status: 500 }),
    reason: 'failed',
    message: "Couldn't rename it. Try again."
  },
  {
    name: 'anything else: 503 without a listed code',
    verb: 'delete',
    error: new HermesError({ kind: 'server', status: 503, code: 'owner_unreachable' }),
    reason: 'failed',
    message: "Couldn't delete it. Try again."
  },
  {
    name: 'anything else: 409 admission_conflict is not retried',
    verb: 'archive',
    error: new HermesError({ kind: 'unexpected', status: 409, code: 'admission_conflict' }),
    reason: 'failed',
    message: "Couldn't archive it. Try again."
  },
  {
    name: 'anything else: unknown 4xx',
    verb: 'archive',
    error: new HermesError({ kind: 'unexpected', status: 418 }),
    reason: 'failed',
    message: "Couldn't archive it. Try again."
  }
])('maps $name to $reason with its fixed message', async ({ verb, error, reason, message }) => {
  const rows = [{ ...ROW, title: SECRET_SESSION_TITLE }]
  const { fake, list, actions } = await setup({ rows, randomIds: ['req-1', 'req-2'] })
  const calls: Recorded[] = []
  serve(fake, calls, call => {
    if (call.method === 'GET') return snapshot()
    throw error
  })

  const outcome = verb === 'rename'
    ? await actions.rename('s1', TYPED_TITLE)
    : verb === 'archive'
      ? await actions.setArchived('s1', true)
      : await actions.delete('s1')

  expect(outcome).toEqual({ ok: false, reason, message })
  expect(outcome.ok === false && outcome.message).not.toContain(TYPED_TITLE)
  expect(outcome.ok === false && outcome.message).not.toContain(SECRET_SESSION_TITLE)
  expect(calls).toHaveLength(2)
  if (reason === 'notFound') expect(list.getState().rows).toEqual([])
  else expect(list.getState().rows).toEqual(rows)
})

it('maps a closed connection to offline with the connection bar’s text and sends nothing', async () => {
  const { fake, connections, gateway, actions } = await setup()
  const calls: Recorded[] = []
  serve(fake, calls, () => snapshot())

  gateway.drop()
  connections.network(false)
  const offline = await actions.delete('s1')
  expect(offline).toEqual({ ok: false, reason: 'offline', message: 'Offline.' })

  connections.network(true)
  gateway.setState({ kind: 'signInRequired' })
  const signIn = await actions.rename('s1', TYPED_TITLE)
  expect(signIn).toEqual({
    ok: false,
    reason: 'offline',
    message: 'Test host needs you to sign in again.'
  })
  expect(signIn.ok === false && signIn.message).not.toContain(TYPED_TITLE)
  expect(calls).toEqual([])
})
