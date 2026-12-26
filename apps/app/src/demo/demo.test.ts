import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import { afterEach, expect, it, vi } from 'vitest'

// `demoMode` is read when the module loads; make sure the suite does not inherit the variable.
vi.hoisted(() => { delete process.env.EXPO_PUBLIC_XOLO_DEMO })

import { createConnectionsStore } from '../state/connections'
import { createSessionStore } from '../state/session'
import { readSessionList } from '../state/session-list'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { readSessionAnswer } from '../transcript/answer'
import { DEMO_HOST, demoApi, demoMode, demoPlatform } from './demo'
import { DEMO_CWD } from './fixtures'
import { everyKindRows, LARGE_SESSION_ROWS, LARGE_SESSION_TITLE } from './sessions'
import { DEMO_TURN_REPLY } from './turn'

function openDemo() {
  const api = demoApi()
  const gateway = demoPlatform.buildGateway(api.host(DEMO_HOST.id))
  gateway.start()
  return { api, gateway }
}

afterEach(() => vi.useRealTimers())

it('is off unless the bundle sets EXPO_PUBLIC_XOLO_DEMO', () => {
  expect(demoMode).toBe(false)
})

it('refuses a demo gateway for a HostApi that demoApi did not make', () => {
  const foreign = fakeAppApi().api.host(testHost.id)
  expect(() => demoPlatform.buildGateway(foreign)).toThrow(
    'The demo gateway needs a HostApi from demoApi().'
  )
})

it('lists one signed-in host and the mockups’ sessions', async () => {
  const { api, gateway } = openDemo()

  expect(await api.hosts.list()).toEqual([DEMO_HOST])
  expect(await api.host(DEMO_HOST.id).authState()).toEqual({
    kind: 'signedIn',
    identity: { userId: 'demo', displayName: 'Demo', provider: 'demo' }
  })

  const answer = (await gateway.request('session.list', {
    scope: 'stored',
    limit: 50
  })) as { sessions: Array<Record<string, unknown>>; scope: string; next_cursor: string | null }
  const rows = readSessionList(answer)
  expect(rows).toHaveLength(50)
  expect(answer.next_cursor).toEqual(expect.any(String))
  expect(rows.slice(0, 7).map(row => row.title)).toEqual([
    'Flaky upload test in CI',
    'Plan the kitchen renovation budget',
    'Summarise the Q3 reading list',
    'Rust lifetimes question',
    'Draft a reply to the landlord',
    'Compare two standing desks',
    LARGE_SESSION_TITLE
  ])
  expect(answer.sessions[0]).toMatchObject({
    id: 's1',
    session_id: 's1',
    resolved_id: 's1',
    title: 'Flaky upload test in CI',
    source: 'local',
    running: false
  })
  // The REST detail row carries the preview the stored picker feed does not.
  expect(await api.host(DEMO_HOST.id).request('GET', '/api/sessions/s1')).toMatchObject({
    id: 's1',
    preview: 'The retry wrapper hides the real failure: the upload resolves before the server writes the file.'
  })
})

it('opens the every-kind session with the host’s stored rows and the files’ cwd', async () => {
  const { gateway } = openDemo()

  const answer = (await gateway.request('session.resume', { session_id: 's1' })) as {
    messages: unknown[]
    info: { title?: string; cwd?: string }
  }
  const session = readSessionAnswer(answer)
  expect(session?.title).toBe('Flaky upload test in CI')
  expect(answer.messages).toHaveLength(everyKindRows().length)
  expect(answer.info.cwd).toBe(DEMO_CWD)
  expect(session?.snapshot.rows[0]).toMatchObject({
    role: 'user',
    text: 'The upload test only fails in CI. Fix it, then chart how long the uploads take.'
  })
  expect(session?.snapshot.rows.at(-1)).toMatchObject({
    role: 'user',
    text: 'Now try it with 10 MB and 50 MB files.'
  })
})

it('generates R17’s long session in the demo host', async () => {
  const { gateway } = openDemo()

  const answer = (await gateway.request('session.resume', { session_id: 's7' })) as {
    messages: unknown[]
  }
  expect(readSessionAnswer(answer)?.title).toBe(LARGE_SESSION_TITLE)
  expect(answer.messages).toHaveLength(LARGE_SESSION_ROWS)
})

it('resumes a session with no rows when omit_messages is set', async () => {
  const { gateway } = openDemo()

  const answer = (await gateway.request('session.resume', {
    session_id: 's7',
    omit_messages: true
  })) as { messages: unknown[]; messages_omitted?: boolean; message_count: number }
  expect(answer.messages).toEqual([])
  expect(answer.messages_omitted).toBe(true)
  expect(answer.message_count).toBe(LARGE_SESSION_ROWS)
  expect(readSessionAnswer(answer)?.snapshot.rows).toEqual([])

  const full = (await gateway.request('session.resume', { session_id: 's7' })) as {
    messages: unknown[]
  }
  expect(full.messages).toHaveLength(LARGE_SESSION_ROWS)
})

it('pages R17’s 2,000-message session 100 rows at a time to its first row', async () => {
  const { gateway } = openDemo()
  const pages: Array<{ rows: Array<Record<string, unknown>>; next_cursor: string | null }> = []
  let cursor: string | null = null

  for (let guard = 0; guard < 25; guard++) {
    const params: Record<string, unknown> = { session_id: 's7', order: 'latest', limit: 100 }
    if (cursor !== null) params.cursor = cursor
    const answer = (await gateway.request('session.transcript', params)) as {
      session_id: string
      rows: Array<Record<string, unknown>>
      next_cursor: string | null
      reset: boolean
    }
    expect(answer.session_id).toBe('s7')
    expect(answer.reset).toBe(false)
    expect(answer.rows.length).toBeGreaterThan(0)
    pages.push({ rows: answer.rows, next_cursor: answer.next_cursor })
    if (answer.next_cursor === null) break
    expect(answer.next_cursor).toMatch(/^[A-Za-z0-9_-]+$/)
    cursor = answer.next_cursor
  }

  expect(pages).toHaveLength(20)
  expect(pages.at(-1)?.next_cursor).toBeNull()
  expect(pages[0]?.rows.map(row => row.row_id)).toEqual(
    Array.from({ length: 100 }, (_, index) => LARGE_SESSION_ROWS - 99 + index)
  )
  expect(pages.at(-1)?.rows[0]?.row_id).toBe(1)
  expect(pages.every(page => page.rows.every(row => row.row_kind === 'message'))).toBe(true)
  // Pages arrive newest first, and each page is oldest first within itself.
  const ordered = [...pages].reverse().flatMap(page => page.rows.map(row => row.row_id))
  expect(ordered).toEqual(Array.from({ length: LARGE_SESSION_ROWS }, (_, index) => index + 1))
})

it('lets a session.transcript page boundary fall inside a turn', async () => {
  const { gateway } = openDemo()
  const first = (await gateway.request('session.transcript', {
    session_id: 's7',
    order: 'latest',
    limit: 101
  })) as { rows: Array<Record<string, unknown>>; next_cursor: string | null }
  expect(first.rows).toHaveLength(101)
  // R17's turns are user and reply pairs, so an odd page size starts on a reply row.
  expect(first.rows[0]).toMatchObject({ role: 'assistant', row_id: 1900 })
  expect(first.rows.at(-1)).toMatchObject({ role: 'assistant', row_id: LARGE_SESSION_ROWS })
  expect(first.next_cursor).toEqual(expect.any(String))

  const second = (await gateway.request('session.transcript', {
    session_id: 's7',
    order: 'latest',
    limit: 101,
    cursor: first.next_cursor
  })) as { rows: Array<Record<string, unknown>> }
  // The user row of the turn the first page started in arrives on the next page.
  expect(second.rows.at(-1)).toMatchObject({ role: 'user', row_id: 1899 })
})

it('plays the every-kind turn when a message is sent in that session', async () => {
  const { gateway } = openDemo()
  vi.useFakeTimers()
  const events: GatewayEvent[] = []
  gateway.onEvent(event => events.push(event))

  await gateway.request('prompt.submit', { session_id: 'run-s1', text: 'Now try it with 10 MB and 50 MB files.' })
  vi.advanceTimersByTime(1_000)
  // A turn that is not over yet: the demo shows a tool being run and a status line.
  expect(events.at(-1)).not.toMatchObject({ type: 'message.complete' })
  expect(events.some(event => event.type === 'tool.start')).toBe(true)
  expect(events.some(event => event.type === 'status.update')).toBe(true)

  vi.advanceTimersByTime(20_000)
  expect(events.map(event => event.type)).toContain('subagent.start')
  expect(events.at(-1)).toMatchObject({
    type: 'message.complete',
    payload: { status: 'complete', text: DEMO_TURN_REPLY }
  })
})

it('answers the host file routes from the demo’s fixtures', async () => {
  const { api } = openDemo()
  const host = api.host(DEMO_HOST.id)

  expect(
    await host.request('GET', `/api/media?path=${encodeURIComponent(`${DEMO_CWD}/timings.svg`)}`)
  ).toMatchObject({ name: 'timings.svg', mime_type: 'image/svg+xml' })
  expect(
    await host.request('GET', `/api/files/read?path=${encodeURIComponent(`${DEMO_CWD}/timings.csv`)}`)
  ).toMatchObject({ name: 'timings.csv', mime_type: 'text/csv' })
})

it('shares the session data between HostApi and the gateway, and reports live states', async () => {
  const { api, gateway } = openDemo()
  const host = api.host(DEMO_HOST.id)
  const events: GatewayEvent[] = []
  gateway.onEvent(event => events.push(event))

  const active = (await gateway.request('session.active_list', {})) as {
    sessions: Array<{ id: string; status: string }>
  }
  expect(active.sessions.map(row => row.status).sort()).toEqual(['waiting', 'working'])

  const created = (await gateway.request('session.create', { source: 'gui', request_id: 'id-1' })) as {
    stored_session_id: string
  }
  expect(await host.request('GET', `/api/sessions/${created.stored_session_id}`)).toMatchObject({
    id: created.stored_session_id,
    profile: 'default',
    is_default_profile: true
  })

  const deleted = await host.request(
    'DELETE',
    '/api/sessions/s4?request_id=del-1&expected_revision=0&expected_generation=0'
  )
  expect(deleted).toMatchObject({ ok: true, session_id: 's4', operation: 'delete', deleted_ids: ['s4'] })
  expect(events.at(-1)).toMatchObject({
    type: 'sessions.changed',
    payload: {
      profiles: ['default'],
      changes: [{ profile: 'default', seq: 1, tree_changed: true, deleted_ids: ['s4'] }]
    }
  })
  const rows = readSessionList(await gateway.request('session.list', { scope: 'stored', limit: 50 }))
  expect(rows.some(row => row.sessionId === 's4')).toBe(false)
  await expect(host.request('GET', '/api/sessions/s4')).rejects.toMatchObject({
    detail: { kind: 'unexpected', status: 404 }
  })
})

it('streams a brief scripted reply in every other session', async () => {
  const { gateway } = openDemo()

  const session = readSessionAnswer(await gateway.request('session.resume', { session_id: 's2' }))
  expect(session?.snapshot.rows).toEqual([])

  vi.useFakeTimers()
  const events: GatewayEvent[] = []
  gateway.onEvent(event => events.push(event))
  await gateway.request('prompt.submit', { session_id: session?.runtimeId, text: 'Run it.' })

  expect(events[0]).toMatchObject({
    type: 'message.start',
    session_id: session?.runtimeId
  })
  vi.advanceTimersByTime(10_000)
  expect(events.filter(event => event.type === 'message.delta').length).toBeGreaterThan(1)
  expect(events.at(-1)).toMatchObject({
    type: 'message.complete',
    payload: { status: 'complete', text: expect.stringContaining('This is the demo host') }
  })
})

it('gives each turn its own id, so a prompt sent mid-reply starts a new reply', async () => {
  const { gateway } = openDemo()
  vi.useFakeTimers()
  const events: GatewayEvent[] = []
  gateway.onEvent(event => events.push(event))

  await gateway.request('prompt.submit', { session_id: 'run-s2', text: 'One.' })
  vi.advanceTimersByTime(120)
  await gateway.request('prompt.submit', { session_id: 'run-s2', text: 'Two.' })
  vi.advanceTimersByTime(10_000)

  const turnIds = events
    .filter(event => event.type === 'message.start')
    .map(event => (event.payload as { turn_id?: string } | undefined)?.turn_id)
  expect(turnIds).toHaveLength(2)
  expect(turnIds[0]).not.toBe(turnIds[1])
  expect(turnIds[1]).toMatch(/^demo-turn-/)
  expect(events.at(-1)).toMatchObject({
    type: 'message.complete',
    payload: { status: 'complete', text: expect.stringContaining('This is the demo host') }
  })
})

it('draws each scripted reply below the prompt it answers', async () => {
  vi.useFakeTimers()
  const connections = createConnectionsStore(demoApi(), demoPlatform.buildGateway)
  const session = createSessionStore(connections, { randomId: demoPlatform.randomId })
  const close = session.open(DEMO_HOST.id, 's2')
  await vi.advanceTimersByTimeAsync(0)
  expect(session.getState().status).toBe('ready')

  await session.send('One.')
  await vi.advanceTimersByTimeAsync(400)
  await session.send('Two.')
  await vi.advanceTimersByTimeAsync(10_000)

  const items = session.getState().transcript.items
  const turns = items.flatMap(item => item.kind === 'turn' ? [item] : [])
  const replyOf = (turn: (typeof turns)[number]): string =>
    turn.parts.flatMap(part => part.kind === 'text' ? [part.text] : []).join('')
  const one = items.findIndex(item => item.kind === 'user' && item.text === 'One.')
  const two = items.findIndex(item => item.kind === 'user' && item.text === 'Two.')
  const first = items.findIndex(item => item.kind === 'turn')
  const last = items.findLastIndex(item => item.kind === 'turn')

  // The first reply is cut short when the second prompt arrives; each sits below its own prompt.
  expect(one).toBeGreaterThan(-1)
  expect(first).toBeGreaterThan(one)
  expect(two).toBeGreaterThan(first)
  expect(last).toBeGreaterThan(two)
  expect(turns).toHaveLength(2)
  expect(replyOf(turns[0]!)).toEqual(expect.not.stringMatching(/does\.$/))
  expect(turns[1]).toMatchObject({ state: 'complete' })
  expect(replyOf(turns[1]!)).toEqual(expect.stringMatching(/does\.$/))
  close()
})
