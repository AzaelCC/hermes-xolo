import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import { afterEach, expect, it, vi } from 'vitest'

// `demoMode` is read when the module loads; make sure the suite does not inherit the variable.
vi.hoisted(() => { delete process.env.EXPO_PUBLIC_XOLO_DEMO })

import { createConnectionsStore } from '../state/connections'
import { createSessionStore } from '../state/session'
import { readSessionList } from '../state/session-list'
import { readSnapshot } from '../state/transcript'
import { DEMO_HOST, demoApi, demoMode, demoPlatform } from './demo'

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

it('lists one signed-in host and the mockups’ sessions', async () => {
  const { api, gateway } = openDemo()

  expect(await api.hosts.list()).toEqual([DEMO_HOST])
  expect(await api.host(DEMO_HOST.id).authState()).toEqual({
    kind: 'signedIn',
    identity: { userId: 'demo', displayName: 'Demo', provider: 'demo' }
  })

  const rows = readSessionList(await gateway.request('session.list', {}))
  expect(rows.map(row => row.title)).toEqual([
    'Flaky upload test in CI',
    'Plan the kitchen renovation budget',
    'Summarise the Q3 reading list',
    'Rust lifetimes question',
    'Draft a reply to the landlord',
    'Compare two standing desks'
  ])
  expect(rows[0]).toMatchObject({
    sessionId: 's1',
    preview: 'The retry wrapper hides the real failure: the upload resolves before the server writes the file.'
  })
})

it('opens the mockups’ conversation and streams a scripted reply', async () => {
  const { gateway } = openDemo()

  const snapshot = readSnapshot(await gateway.request('session.resume', { session_id: 's1' }))
  expect(snapshot?.title).toBe('Flaky upload test in CI')
  expect(snapshot?.messages.map(message => message.role)).toEqual(['user', 'assistant', 'user'])
  expect(snapshot?.messages[0]).toEqual({ role: 'user', text: 'Why does the upload test only fail in CI?' })
  expect(snapshot?.messages[2]).toEqual({ role: 'user', text: 'Fix it and run the test 50 times.' })

  vi.useFakeTimers()
  const events: GatewayEvent[] = []
  gateway.onEvent(event => events.push(event))
  await gateway.request('prompt.submit', { session_id: snapshot?.runtimeId, text: 'Run it.' })

  expect(events[0]).toMatchObject({
    type: 'message.start',
    session_id: snapshot?.runtimeId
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

  await gateway.request('prompt.submit', { session_id: 'run-s1', text: 'One.' })
  vi.advanceTimersByTime(120)
  await gateway.request('prompt.submit', { session_id: 'run-s1', text: 'Two.' })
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
  const close = session.open(DEMO_HOST.id, 's1')
  await vi.advanceTimersByTimeAsync(0)
  expect(session.getState().status).toBe('ready')

  await session.send('One.')
  await vi.advanceTimersByTimeAsync(400)
  await session.send('Two.')
  await vi.advanceTimersByTimeAsync(10_000)

  const items = session.getState().items
  const messages = items.flatMap(item => item.kind === 'message' ? [item] : [])
  const replies = messages.filter(message => message.role === 'assistant')
  const one = messages.findIndex(message => message.text === 'One.')
  const two = messages.findIndex(message => message.text === 'Two.')
  const first = messages.findIndex(message => message.role === 'assistant' && message.text.includes('This is the demo host'))
  const last = messages.findLastIndex(message => message.role === 'assistant')

  // The first reply is cut short when the second prompt arrives; each sits below its own prompt.
  expect(one).toBeGreaterThan(-1)
  expect(first).toBeGreaterThan(one)
  expect(two).toBeGreaterThan(first)
  expect(last).toBeGreaterThan(two)
  expect(replies).toHaveLength(3)
  expect(messages[first]).toMatchObject({ text: expect.not.stringMatching(/does\.$/) })
  expect(messages[last]).toMatchObject({ status: undefined, text: expect.stringMatching(/does\.$/) })
  close()
})
