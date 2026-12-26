import { HermesError, type GatewayEvent } from '@xolo/hermes-client/gateway'
import { expect, it } from 'vitest'
import {
  DEMO_ARCHIVED_COUNT,
  DEMO_SESSION_COUNT,
  DEMO_WAITING_SESSION_ID,
  DEMO_WORKING_SESSION_ID
} from './session-data'
import {
  createDemoSessionHost,
  type DemoHttpResponse,
  type DemoSessionHost
} from './session-host'

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0)
const now = (): number => NOW

function createHost(): DemoSessionHost {
  return createDemoSessionHost({ now })
}

function bodyOf<T>(response: DemoHttpResponse): T {
  return response.body as T
}

function deleteSession(
  host: DemoSessionHost,
  sessionId: string,
  params: Record<string, string>
): DemoHttpResponse {
  const query = Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
  return host.http('DELETE', `/api/sessions/${sessionId}${query === '' ? '' : `?${query}`}`)
}

interface Snapshot {
  session_id: string
  exists: boolean
  runtime_revision: number
  runtime_generation: number | null
  project_id: null
}

it('pages a stored session list of 120 to its end, with host-shaped rows and ages from minutes to years', () => {
  const host = createHost()
  const seen: string[] = []
  const pageSizes: number[] = []
  let cursor: string | null = null
  let first: Record<string, unknown> | undefined
  let oldest = now() / 1000
  let sawUntitled = false

  for (let guard = 0; guard < 10; guard++) {
    const answer = host.listSessions({
      scope: 'stored',
      limit: 50,
      ...(cursor === null ? {} : { cursor })
    }) as {
      sessions: Array<Record<string, unknown>>
      scope: string
      next_cursor: string | null
    }
    expect(answer.scope).toBe('stored')
    if (answer.next_cursor !== null) expect(answer.next_cursor).toMatch(/^[A-Za-z0-9_-]+$/)
    pageSizes.push(answer.sessions.length)
    for (const row of answer.sessions) {
      first ??= row
      if (row.title === '') sawUntitled = true
      expect(row).toMatchObject({
        id: expect.any(String),
        session_id: row.id,
        resolved_id: row.id,
        title: expect.any(String),
        source: 'local',
        started_at: expect.any(Number),
        message_count: expect.any(Number),
        model: 'demo-model',
        running: false
      })
      seen.push(String(row.id))
      oldest = Math.min(oldest, Number(row.started_at))
    }
    if (answer.next_cursor === null) break
    cursor = answer.next_cursor
  }

  expect(pageSizes).toEqual([50, 50, 20])
  expect(seen).toHaveLength(DEMO_SESSION_COUNT)
  expect(new Set(seen).size).toBe(DEMO_SESSION_COUNT)
  expect(first).toMatchObject({ id: 's1', title: 'Flaky upload test in CI' })
  expect(seen).not.toContain('s121')
  // Newest first, and the oldest reaches years back.
  expect(first?.started_at).toBe(Math.round((NOW - 3 * 60_000) / 1000))
  expect(now() / 1000 - oldest).toBeGreaterThan(365 * 24 * 60 * 60)
  // The stored feed has untitled rows (`_picker_row` returns an empty title).
  expect(sawUntitled).toBe(true)
  const untitled = Array.from({ length: DEMO_SESSION_COUNT }, (_, index) =>
    host.find(`s${index + 1}`)
  ).filter(row => row?.title === null)
  expect(untitled.length).toBeGreaterThan(0)
})

it('serves the archived filter and one row in the REST shapes', () => {
  const host = createHost()
  const only = host.http('GET', '/api/sessions?archived=only&order=recent&limit=50&offset=0')
  expect(only.status).toBe(200)
  const page = bodyOf<{
    sessions: Array<Record<string, unknown>>
    total: number
    limit: number
    offset: number
    storage: Record<string, unknown>
  }>(only)
  expect(page.sessions).toHaveLength(DEMO_ARCHIVED_COUNT)
  expect(page.total).toBe(DEMO_ARCHIVED_COUNT)
  expect(page.limit).toBe(50)
  expect(page.offset).toBe(0)
  expect(page.storage).toEqual({})
  for (const row of page.sessions) {
    expect(row).toMatchObject({
      id: expect.any(String),
      source: 'local',
      archived: true,
      pinned: false,
      hidden: false,
      preview: expect.any(String),
      last_active: expect.any(Number),
      message_count: expect.any(Number),
      is_active: expect.any(Boolean),
      profile: 'default',
      is_default_profile: true
    })
  }
  const lastActives = page.sessions.map(row => Number(row.last_active))
  expect(lastActives).toEqual([...lastActives].sort((a, b) => b - a))

  const paged = bodyOf<{ sessions: Array<Record<string, unknown>> }>(
    host.http('GET', '/api/sessions?archived=only&order=recent&limit=3&offset=3')
  )
  expect(paged.sessions.map(row => row.id)).toEqual(
    page.sessions.slice(3, 6).map(row => row.id)
  )

  const main = bodyOf<{ sessions: Array<Record<string, unknown>>; total: number }>(
    host.http('GET', '/api/sessions?archived=exclude&order=recent&limit=100')
  )
  expect(main.total).toBe(DEMO_SESSION_COUNT)
  expect(main.sessions).toHaveLength(100)
  expect(main.sessions.some(row => row.archived === true)).toBe(false)

  const all = bodyOf<{ total: number }>(
    host.http('GET', '/api/sessions?archived=include&order=recent&limit=100')
  )
  expect(all.total).toBe(DEMO_SESSION_COUNT + DEMO_ARCHIVED_COUNT)

  const storedHidden = host.listSessions({
    scope: 'stored',
    limit: 200,
    include_hidden: true
  }) as { sessions: Array<Record<string, unknown>> }
  expect(storedHidden.sessions).toHaveLength(DEMO_SESSION_COUNT)
  expect(storedHidden.sessions.some(row => row.id === 's121')).toBe(false)

  expect(host.http('GET', '/api/sessions?archived=maybe')).toEqual({
    status: 400,
    body: { detail: 'archived must be one of: exclude, only, include' }
  })

  const detail = host.http('GET', '/api/sessions/s1')
  expect(detail.status).toBe(200)
  expect(detail.body).toMatchObject({
    id: 's1',
    title: 'Flaky upload test in CI',
    preview:
      'The retry wrapper hides the real failure: the upload resolves before the server writes the file.',
    archived: false,
    profile: 'default',
    is_default_profile: true,
    is_active: true
  })
  expect(host.http('GET', '/api/sessions/missing')).toEqual({
    status: 404,
    body: { detail: 'Session not found' }
  })
})

it('serves session.transcript pages, oldest or latest, and refuses bad cursors and params', () => {
  const host = createHost()

  const newest = host.transcript({ session_id: 's8', order: 'latest', limit: 1 }) as {
    session_id: string
    rows: Array<Record<string, unknown>>
    next_cursor: string | null
    reset: boolean
  }
  expect(newest).toMatchObject({
    session_id: 's8',
    reset: false,
    next_cursor: expect.any(String),
    rows: [{ row_id: 2, row_kind: 'message', role: 'assistant' }]
  })
  const olderRow = host.transcript({
    session_id: 's8',
    order: 'latest',
    limit: 1,
    cursor: newest.next_cursor
  }) as { rows: Array<Record<string, unknown>>; next_cursor: string | null }
  expect(olderRow).toMatchObject({
    next_cursor: null,
    rows: [{ row_id: 1, row_kind: 'message', role: 'user' }]
  })

  const forward = host.transcript({ session_id: 's8', order: 'oldest', limit: 1 }) as {
    rows: Array<Record<string, unknown>>
    next_cursor: string | null
  }
  expect(forward).toMatchObject({ next_cursor: expect.any(String), rows: [{ row_id: 1 }] })
  const forwardNext = host.transcript({
    session_id: 's8',
    order: 'oldest',
    limit: 1,
    cursor: forward.next_cursor
  }) as { rows: Array<Record<string, unknown>>; next_cursor: string | null }
  expect(forwardNext).toMatchObject({ next_cursor: expect.any(String), rows: [{ row_id: 2 }] })
  const caughtUp = host.transcript({
    session_id: 's8',
    order: 'oldest',
    limit: 1,
    cursor: forwardNext.next_cursor
  }) as { rows: Array<Record<string, unknown>>; next_cursor: string | null }
  expect(caughtUp.rows).toEqual([])
  expect(caughtUp.next_cursor).toEqual(expect.any(String))

  // A cursor belongs to one session and one order.
  expect(() =>
    host.transcript({ session_id: 's9', order: 'latest', limit: 1, cursor: newest.next_cursor })
  ).toThrow(HermesError)
  expect(() =>
    host.transcript({ session_id: 's8', order: 'oldest', limit: 1, cursor: newest.next_cursor })
  ).toThrow(HermesError)
  expect(() => host.transcript({ session_id: 's8', limit: 0 })).toThrow(HermesError)
  expect(() => host.transcript({ session_id: 's8', limit: 501 })).toThrow(HermesError)
  expect(() => host.transcript({ session_id: 's8', bogus: true })).toThrow(HermesError)

  const missing = (() => {
    try {
      host.transcript({ session_id: 'missing', order: 'latest' })
      return undefined
    } catch (error) {
      return error
    }
  })()
  expect(missing).toMatchObject({ detail: { kind: 'rpc', code: 4001, message: 'not_found' } })
  // The cursor is checked before the session lookup, as the host does.
  const badCursor = (() => {
    try {
      host.transcript({ session_id: 'missing', order: 'latest', cursor: 'not a cursor' })
      return undefined
    } catch (error) {
      return error
    }
  })()
  expect(badCursor).toMatchObject({
    detail: { kind: 'rpc', code: 4001, message: 'invalid_params' }
  })

  expect(
    host.transcript({ session_id: 's8', subagent_id: 'child-1', order: 'latest' })
  ).toEqual({
    session_id: 's8',
    rows: [],
    next_cursor: null,
    reset: false,
    subagent_id: 'child-1',
    available: false
  })

  // A latest cursor names an absolute page edge, so rows appended at the end do not shift it.
  const growing = host.find('s8')
  expect(growing).toBeDefined()
  const newestFirst = host.transcript({ session_id: 's8', order: 'latest', limit: 1 }) as {
    next_cursor: string | null
  }
  growing?.transcript.push({ role: 'assistant', text: 'A later reply.', row_id: 3, timestamp: 0 })
  expect(
    host.transcript({
      session_id: 's8',
      order: 'latest',
      limit: 1,
      cursor: newestFirst.next_cursor
    })
  ).toMatchObject({ rows: [{ row_id: 1 }], next_cursor: null })
})

it('reports one working and one waiting session on session.active_list', () => {
  const host = createHost()
  const answer = host.activeList({}) as {
    sessions: Array<Record<string, unknown>>
  }
  expect(answer.sessions).toHaveLength(2)
  const statuses = answer.sessions.map(row => row.status).sort()
  expect(statuses).toEqual(['waiting', 'working'])
  expect(answer.sessions.find(row => row.status === 'working')).toMatchObject({
    id: DEMO_WORKING_SESSION_ID,
    session_key: DEMO_WORKING_SESSION_ID,
    current: false,
    title: 'Flaky upload test in CI',
    source: 'local',
    preview: '',
    model: 'demo-model',
    started_at: expect.any(Number),
    last_active: expect.any(Number),
    message_count: expect.any(Number)
  })
  expect(answer.sessions.find(row => row.status === 'waiting')).toMatchObject({
    id: DEMO_WAITING_SESSION_ID,
    session_key: DEMO_WAITING_SESSION_ID,
    status: 'waiting',
    title: 'Plan the kitchen renovation budget'
  })

  const current = host.activeList({ current_session_id: DEMO_WAITING_SESSION_ID }) as {
    sessions: Array<Record<string, unknown>>
  }
  expect(current.sessions.find(row => row.id === DEMO_WAITING_SESSION_ID)?.current).toBe(true)
  expect(
    current.sessions.find(row => row.id === DEMO_WORKING_SESSION_ID)?.current
  ).toBe(false)
})

it('keeps the live session.list feed and active_list on the same live sessions', () => {
  const host = createHost()
  const live = (includeHidden = false): Array<Record<string, unknown>> =>
    (
      host.listSessions({
        scope: 'live',
        ...(includeHidden ? { include_hidden: true } : {})
      }) as { sessions: Array<Record<string, unknown>>; scope: string }
    ).sessions
  const active = (): Array<Record<string, unknown>> =>
    (host.activeList({}) as { sessions: Array<Record<string, unknown>> }).sessions

  expect(live().map(row => row.id)).toEqual([DEMO_WORKING_SESSION_ID, DEMO_WAITING_SESSION_ID])
  expect(live().every(row => row.running === true)).toBe(true)
  expect(live().some(row => row.id === 's3')).toBe(false)

  // session.resume attaches a stored session as an idle live session.
  host.open('s3')
  expect(live().map(row => row.id)).toEqual([DEMO_WORKING_SESSION_ID, DEMO_WAITING_SESSION_ID, 's3'])
  expect(live().find(row => row.id === 's3')).toMatchObject({ running: false, title: 'Summarise the Q3 reading list' })
  expect(active().find(row => row.id === 's3')).toMatchObject({ status: 'idle', current: false })
  expect(active().find(row => row.id === DEMO_WORKING_SESSION_ID)).toMatchObject({ status: 'working' })
  expect(active().find(row => row.id === DEMO_WAITING_SESSION_ID)).toMatchObject({ status: 'waiting' })

  // session.create adds a live idle session too.
  const created = host.create()
  expect(live().map(row => row.id)).toContain(created.id)
  expect(live().find(row => row.id === created.id)).toMatchObject({ running: false, title: '' })
  expect(active().find(row => row.id === created.id)).toMatchObject({ status: 'idle' })

  // Archiving hides a live row from the default live feed, not with include_hidden; active_list
  // still reports it, as the host's does.
  expect(
    host.http('PATCH', '/api/sessions/s3', {
      request_id: 'archive-live',
      expected_revision: 0,
      archived: true
    }).status
  ).toBe(200)
  expect(live().map(row => row.id)).not.toContain('s3')
  expect(live(true).map(row => row.id)).toContain('s3')
  expect(active().find(row => row.id === 's3')).toMatchObject({ status: 'idle' })
  // The stored scope never lists archived rows, even with include_hidden.
  const stored = (
    host.listSessions({ scope: 'stored', limit: 200, include_hidden: true }) as {
      sessions: Array<Record<string, unknown>>
    }
  ).sessions
  expect(stored.some(row => row.id === 's3' || row.id === 's121')).toBe(false)
})

it('refuses invalid gateway params as rpc errors and treats cursors as opaque', () => {
  const host = createHost()
  const answer = host.listSessions({ scope: 'stored', limit: 50 }) as {
    next_cursor: string
  }
  expect(answer.next_cursor).toMatch(/^[A-Za-z0-9_-]+$/)
  expect(answer.next_cursor).not.toContain('.')

  const refusal = (): unknown => {
    try {
      host.listSessions({ scope: 'stored', limit: 50, cursor: 'not a demo cursor' })
      return undefined
    } catch (error) {
      return error
    }
  }
  const caught = refusal()
  expect(caught).toBeInstanceOf(HermesError)
  expect(caught).toMatchObject({ detail: { kind: 'rpc', code: 4001, message: 'invalid_params' } })
  expect(() => host.activeList({ bogus: true })).toThrow(HermesError)
})

it('searches titles and message text across archived rows, with >>> <<< snippets', () => {
  const host = createHost()
  const search = (query: string, limit?: number): Array<Record<string, unknown>> => {
    const suffix = limit === undefined ? '' : `&limit=${limit}`
    const response = host.http(
      'GET',
      `/api/sessions/search?q=${encodeURIComponent(query)}${suffix}`
    )
    expect(response.status).toBe(200)
    return bodyOf<{ results: Array<Record<string, unknown>> }>(response).results
  }

  // A message-only match ("mezcal" is not in the title).
  const mezcal = search('mezcal')
  expect(mezcal[0]).toMatchObject({
    session_id: 's8',
    id: 's8',
    title: 'Plan the trip to Oaxaca',
    archived: false,
    role: 'user',
    source: 'local',
    profile: 'default',
    is_default_profile: true,
    message_count: 2,
    session_started: expect.any(Number),
    last_active: expect.any(Number)
  })
  expect(String(mezcal[0]?.snippet)).toContain('>>>mezcal<<<')

  // Archived rows are searched too, matched on their messages.
  const upload = search('upload', 50)
  expect(upload.some(row => row.session_id === 's121' && row.archived === true)).toBe(true)
  const archivedHit = upload.find(row => row.session_id === 's121')
  expect(String(archivedHit?.snippet)).toMatch(/>>>upload<<</i)
  expect(upload.some(row => row.session_id === 's1')).toBe(true)

  // A title-only match keeps the preview as its snippet and has no role.
  const titleOnly = search('kestrel')
  expect(titleOnly).toHaveLength(1)
  expect(titleOnly[0]).toMatchObject({
    session_id: 's122',
    title: 'Kestrel migration plan',
    archived: true,
    role: null,
    snippet: 'Here is the summary.'
  })
  expect(String(titleOnly[0]?.snippet)).not.toContain('>>>')

  // Untitled and archived, matched only by its message text.
  const lighthouse = search('lighthouse')
  expect(lighthouse.some(row => row.session_id === 's123')).toBe(true)
  const untitledHit = lighthouse.find(row => row.session_id === 's123')
  expect(untitledHit).toMatchObject({ title: null, archived: true })
  expect(String(untitledHit?.snippet)).toMatch(/>>>lighthouse<<</i)

  expect(search('')).toEqual([])
  expect(search('   ')).toEqual([])
  expect(search('upload', 1)).toHaveLength(1)
})

it('fences edits: missing identity, conflict, busy delete and not_found', () => {
  const host = createHost()
  const snapshot = (sessionId: string): Snapshot =>
    bodyOf<Snapshot>(
      host.http('GET', `/api/sessions/${sessionId}/mutation-snapshot`)
    )

  expect(snapshot('s2')).toEqual({
    session_id: 's2',
    exists: true,
    runtime_revision: 0,
    runtime_generation: 0,
    project_id: null
  })
  expect(snapshot('missing')).toEqual({
    session_id: 'missing',
    exists: false,
    runtime_revision: 0,
    runtime_generation: null,
    project_id: null
  })

  // No identity at all is the host's client-upgrade refusal.
  const noIdentity = host.http('PATCH', '/api/sessions/s2', { title: 'Kitchen plan' })
  expect(noIdentity.status).toBe(409)
  expect(bodyOf<{ detail: string }>(noIdentity).detail).toContain('client_upgrade_required')

  // request_id alone, or expected_revision alone, is mutation_identity_required.
  expect(
    host.http('PATCH', '/api/sessions/s2', { request_id: 'req-1', title: 'Kitchen plan' })
  ).toEqual({ status: 409, body: { detail: 'mutation_identity_required' } })
  expect(
    host.http('PATCH', '/api/sessions/s2', {
      expected_revision: 0,
      title: 'Kitchen plan'
    })
  ).toEqual({ status: 409, body: { detail: 'mutation_identity_required' } })
  expect(host.find('s2')?.title).toBe('Plan the kitchen renovation budget')
  expect(snapshot('s2').runtime_revision).toBe(0)

  // A stale revision conflicts; an unknown id is not_found.
  expect(
    host.http('PATCH', '/api/sessions/s2', {
      request_id: 'req-2',
      expected_revision: 1,
      title: 'Kitchen plan'
    })
  ).toEqual({ status: 409, body: { detail: 'revision_conflict' } })
  expect(
    host.http('PATCH', '/api/sessions/missing', {
      request_id: 'req-3',
      expected_revision: 0,
      title: 'Kitchen plan'
    })
  ).toEqual({ status: 404, body: { detail: 'not_found' } })
  expect(host.find('s2')?.title).toBe('Plan the kitchen renovation budget')

  // A running session's delete is refused session_busy, and it is not deleted.
  expect(
    deleteSession(host, DEMO_WORKING_SESSION_ID, {
      request_id: 'del-1',
      expected_revision: '0',
      expected_generation: '0'
    })
  ).toEqual({ status: 409, body: { detail: 'session_busy' } })
  expect(host.find(DEMO_WORKING_SESSION_ID)).toBeDefined()
  expect(
    deleteSession(host, DEMO_WAITING_SESSION_ID, {
      request_id: 'del-2',
      expected_revision: '0',
      expected_generation: '0'
    })
  ).toEqual({ status: 409, body: { detail: 'session_busy' } })

  // DELETE requires expected_revision too, and expected_generation; a wrong one is stale_generation.
  expect(
    deleteSession(host, 's4', { request_id: 'del-3', expected_revision: '0' })
  ).toEqual({ status: 400, body: { detail: 'invalid_params' } })
  expect(
    deleteSession(host, 's4', { request_id: 'del-3b', expected_generation: '0' })
  ).toEqual({ status: 409, body: { detail: 'mutation_identity_required' } })
  expect(
    deleteSession(host, 's4', {
      request_id: 'del-4',
      expected_revision: '0',
      expected_generation: '1'
    })
  ).toEqual({ status: 409, body: { detail: 'stale_generation' } })
  expect(
    deleteSession(host, 's4', {
      request_id: 'del-5',
      expected_revision: '3',
      expected_generation: '0'
    })
  ).toEqual({ status: 409, body: { detail: 'revision_conflict' } })
  expect(
    deleteSession(host, 's4', {})
  ).toEqual({ status: 409, body: { detail: expect.stringContaining('client_upgrade_required') } })

  // Deleting an absent id is the host's idempotent already_absent success.
  expect(
    deleteSession(host, 'missing', {
      request_id: 'del-6',
      expected_revision: '0',
      expected_generation: '0'
    })
  ).toEqual({ status: 200, body: { ok: true, already_absent: true } })
})

it('renames, archives and deletes with the fence counters and receipts', () => {
  const host = createHost()
  const snapshot = (sessionId: string): Snapshot =>
    bodyOf<Snapshot>(host.http('GET', `/api/sessions/${sessionId}/mutation-snapshot`))

  const renamed = host.http('PATCH', '/api/sessions/s2', {
    request_id: 'req-4',
    expected_revision: 0,
    title: '  Kitchen   plan  '
  })
  expect(renamed).toEqual({
    status: 200,
    body: {
      ok: true,
      session_id: 's2',
      revision: 1,
      execution_generation: 0,
      operation: 'sidebar',
      title: 'Kitchen plan'
    }
  })
  expect(host.find('s2')?.title).toBe('Kitchen plan')
  expect(snapshot('s2').runtime_revision).toBe(1)
  expect(host.http('GET', '/api/sessions/s2').body).toMatchObject({ title: 'Kitchen plan' })

  // An exact retry replays the stored answer without changing the row again.
  expect(
    host.http('PATCH', '/api/sessions/s2', {
      request_id: 'req-4',
      expected_revision: 0,
      title: '  Kitchen   plan  '
    })
  ).toEqual(renamed)
  expect(snapshot('s2').runtime_revision).toBe(1)
  expect(
    host.http('PATCH', '/api/sessions/s2', {
      request_id: 'req-4',
      expected_revision: 0,
      title: 'Another title'
    })
  ).toEqual({ status: 409, body: { detail: 'admission_conflict' } })

  const archived = host.http('PATCH', '/api/sessions/s3', {
    request_id: 'req-5',
    expected_revision: 0,
    archived: true
  })
  expect(archived).toEqual({
    status: 200,
    body: {
      ok: true,
      session_id: 's3',
      revision: 1,
      execution_generation: 0,
      operation: 'sidebar',
      archived: true
    }
  })
  expect(host.http('GET', '/api/sessions/s3').body).toMatchObject({ archived: true })
  expect(
    bodyOf<{ sessions: Array<Record<string, unknown>> }>(
      host.http('GET', '/api/sessions?archived=only&order=recent&limit=50')
    ).sessions.some(row => row.id === 's3')
  ).toBe(true)
  expect(
    bodyOf<{ total: number }>(host.http('GET', '/api/sessions?archived=exclude&limit=100')).total
  ).toBe(DEMO_SESSION_COUNT - 1)

  const unarchived = host.http('PATCH', '/api/sessions/s3', {
    request_id: 'req-6',
    expected_revision: 1,
    archived: false
  })
  expect(unarchived).toEqual({
    status: 200,
    body: {
      ok: true,
      session_id: 's3',
      revision: 2,
      execution_generation: 0,
      operation: 'sidebar',
      archived: false
    }
  })
  expect(
    bodyOf<{ total: number }>(host.http('GET', '/api/sessions?archived=exclude&limit=100')).total
  ).toBe(DEMO_SESSION_COUNT)

  const deleted = deleteSession(host, 's4', {
    request_id: 'del-7',
    expected_revision: '0',
    expected_generation: '0'
  })
  expect(deleted).toEqual({
    status: 200,
    body: {
      ok: true,
      session_id: 's4',
      revision: 1,
      execution_generation: 0,
      operation: 'delete',
      deleted_ids: ['s4']
    }
  })
  expect(host.find('s4')).toBeUndefined()
  expect(host.http('GET', '/api/sessions/s4')).toEqual({
    status: 404,
    body: { detail: 'Session not found' }
  })
  expect(snapshot('s4')).toEqual({
    session_id: 's4',
    exists: false,
    runtime_revision: 0,
    runtime_generation: null,
    project_id: null
  })
  expect(
    deleteSession(host, 's4', {
      request_id: 'del-8',
      expected_revision: '0',
      expected_generation: '0'
    })
  ).toEqual({ status: 200, body: { ok: true, already_absent: true } })
})

it('emits sessions.changed with the next seq and the changed id, and session.title on a rename', () => {
  const host = createHost()
  const events: GatewayEvent[] = []
  host.subscribe(event => events.push(event))

  expect(
    host.http('PATCH', '/api/sessions/s2', {
      request_id: 'req-1',
      expected_revision: 0,
      title: 'Renamed session'
    }).status
  ).toBe(200)
  expect(events.map(event => event.type)).toEqual(['sessions.changed', 'session.title'])
  expect(events[0]).toMatchObject({
    session_id: '',
    payload: {
      profiles: ['default'],
      changes: [
        {
          profile: 'default',
          seq: 1,
          full_refresh: false,
          tree_changed: false,
          session_ids: ['s2']
        }
      ]
    }
  })
  expect(events[1]).toMatchObject({
    session_id: 'run-s2',
    payload: { session_id: 's2', title: 'Renamed session' }
  })

  events.length = 0
  expect(
    host.http('PATCH', '/api/sessions/s3', {
      request_id: 'req-2',
      expected_revision: 0,
      archived: true
    }).status
  ).toBe(200)
  expect(events.map(event => event.type)).toEqual(['sessions.changed'])
  expect(events[0]).toMatchObject({
    payload: {
      changes: [
        {
          profile: 'default',
          seq: 2,
          full_refresh: false,
          tree_changed: true,
          session_ids: ['s3']
        }
      ]
    }
  })

  events.length = 0
  expect(
    deleteSession(host, 's4', {
      request_id: 'del-1',
      expected_revision: '0',
      expected_generation: '0'
    }).status
  ).toBe(200)
  expect(events.map(event => event.type)).toEqual(['sessions.changed'])
  expect(events[0]).toMatchObject({
    payload: {
      changes: [
        {
          profile: 'default',
          seq: 3,
          full_refresh: false,
          tree_changed: true,
          deleted_ids: ['s4']
        }
      ]
    }
  })
  expect(JSON.stringify(events[0])).not.toContain('session_ids')

  // Refusals neither emit nor spend a sequence number.
  events.length = 0
  expect(
    host.http('PATCH', '/api/sessions/s5', {
      request_id: 'req-3',
      expected_revision: 9,
      title: 'Refused'
    }).status
  ).toBe(409)
  expect(
    deleteSession(host, DEMO_WORKING_SESSION_ID, {
      request_id: 'del-2',
      expected_revision: '0',
      expected_generation: '0'
    }).status
  ).toBe(409)
  expect(events).toEqual([])

  expect(
    host.http('PATCH', '/api/sessions/s5', {
      request_id: 'req-4',
      expected_revision: 0,
      title: 'After refusals'
    }).status
  ).toBe(200)
  expect(events[0]).toMatchObject({
    payload: { changes: [{ profile: 'default', seq: 4, session_ids: ['s5'] }] }
  })
})
