import { HermesError } from '@xolo/hermes-client/gateway'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { createConnectionsStore } from './connections'
import { BACKGROUND_STOP_MS, createLifecycle } from './lifecycle'
import { createLiveStates, LIVE_POLL_MS } from './live-states'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** A connected host, its live states, and what the host answers to `session.active_list`. */
function setup() {
  const platform = fakePlatform()
  const connections = createConnectionsStore(fakeAppApi().api, platform.platform.buildGateway)
  const liveStates = createLiveStates(connections)
  const stop = liveStates.start()
  connections.acquire(testHost.id)
  const fake = platform.latest()
  const host = { sessions: [{ id: 's1', session_key: 's1', status: 'working' }] as unknown[] }
  fake.answer('session.active_list', () => ({ sessions: host.sessions }))
  const polls = () => fake.request.mock.calls.filter(([method]) => method === 'session.active_list').length
  const shown = () => Object.fromEntries(liveStates.getState().byId)
  return { connections, liveStates, stop, fake, host, polls, shown }
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

it.each([
  ['working', 'running'],
  ['streaming', 'running'],
  ['starting', 'running'],
  ['resuming', 'running'],
  ['waiting', 'needsYou'],
  ['idle', undefined],
  ['hibernating', undefined],
  [undefined, undefined]
])('maps the host status %s to %s', async (status, state) => {
  const { liveStates, fake, host, shown } = setup()
  host.sessions = [{ id: 's1', session_key: 's1', status }]
  liveStates.watch(testHost.id)
  fake.open()
  await tick()
  expect(shown()).toEqual(state ? { s1: state } : {})
})

it('keys a state by the stored id, and skips what it cannot read', async () => {
  const { liveStates, fake, host, shown } = setup()
  host.sessions = [
    { id: 'runtime-1', session_key: 'stored-1', status: 'working' },
    { session_key: 'stored-2', status: 'waiting' },
    { id: 'runtime-3', status: 'working' },
    null
  ]
  liveStates.watch(testHost.id)
  fake.open()
  await tick()
  expect(shown()).toEqual({ 'stored-1': 'running', 'stored-2': 'needsYou' })
})

it('asks every 3 s for the host’s profile, and drops a state the host no longer lists', async () => {
  const { liveStates, fake, host, polls, shown } = setup()
  fake.open()
  liveStates.watch(testHost.id, 'work')
  await tick()
  expect(fake.request).toHaveBeenLastCalledWith('session.active_list', { profile: 'work' })
  expect(polls()).toBe(1)
  await tick(LIVE_POLL_MS - 1)
  expect(polls()).toBe(1)
  host.sessions = []
  await tick(1)
  expect(polls()).toBe(2)
  expect(shown()).toEqual({})
})

it('tells its subscribers only when an answer changes something', async () => {
  const { liveStates, fake } = setup()
  liveStates.watch(testHost.id)
  fake.open()
  await tick()
  const listener = vi.fn()
  liveStates.subscribe(listener)
  await tick(LIVE_POLL_MS * 3)
  expect(listener).not.toHaveBeenCalled()
})

it('keeps the last answer through one failed poll and clears on the second', async () => {
  const { liveStates, fake, polls, shown } = setup()
  liveStates.watch(testHost.id)
  fake.open()
  await tick()
  const refuse = () => { throw new HermesError({ kind: 'rpc', code: -32000, message: 'refused' }) }

  fake.answer('session.active_list', refuse)
  await tick(LIVE_POLL_MS)
  expect(shown()).toEqual({ s1: 'running' })

  // A success in between starts the count again.
  fake.answer('session.active_list', () => ({ sessions: [{ session_key: 's1', status: 'waiting' }] }))
  await tick(LIVE_POLL_MS)
  fake.answer('session.active_list', refuse)
  await tick(LIVE_POLL_MS)
  expect(shown()).toEqual({ s1: 'needsYou' })

  // An answer without a list is a failure too.
  fake.answer('session.active_list', () => ({}))
  await tick(LIVE_POLL_MS)
  expect(shown()).toEqual({})

  fake.answer('session.active_list', () => ({ sessions: [{ session_key: 's1', status: 'working' }] }))
  await tick(LIVE_POLL_MS)
  expect(shown()).toEqual({ s1: 'running' })
  expect(polls()).toBe(6)
})

it('polls only while a list is on screen', async () => {
  const { liveStates, fake, polls, shown } = setup()
  fake.open()
  await tick(LIVE_POLL_MS * 3)
  expect(polls()).toBe(0)

  const sidebar = liveStates.watch(testHost.id)
  const list = liveStates.watch(testHost.id)
  await tick()
  expect(polls()).toBe(1)
  sidebar()
  await tick(LIVE_POLL_MS)
  expect(polls()).toBe(2)
  list()
  await tick(LIVE_POLL_MS * 3)
  expect(polls()).toBe(2)
  expect(shown()).toEqual({ s1: 'running' })
})

it('keeps the last states while the list is away, then replaces them whole on the first answer', async () => {
  const { liveStates, fake, host, polls, shown } = setup()
  host.sessions = [
    { session_key: 'busy', status: 'working' },
    { session_key: 'done', status: 'waiting' }
  ]
  fake.open()
  const away = liveStates.watch(testHost.id)
  await tick()
  expect(shown()).toEqual({ busy: 'running', done: 'needsYou' })

  away()
  host.sessions = [{ session_key: 'busy', status: 'working' }]
  await tick(LIVE_POLL_MS * 3)
  expect(polls()).toBe(1)
  expect(shown()).toEqual({ busy: 'running', done: 'needsYou' })

  const changes: Record<string, string>[] = []
  liveStates.subscribe(() => { changes.push(shown()) })
  const answer = Promise.withResolvers<unknown>()
  fake.answer('session.active_list', () => answer.promise)
  liveStates.watch(testHost.id)
  expect(polls()).toBe(2)
  await tick()
  // The running one keeps its pill while the first answer is out; neither row changes.
  expect(shown()).toEqual({ busy: 'running', done: 'needsYou' })
  answer.resolve({ sessions: [{ session_key: 'busy', status: 'working' }] })
  await tick()
  expect(shown()).toEqual({ busy: 'running' })
  // One update: the finished one leaves and the running one never loses its pill.
  expect(changes).toEqual([{ busy: 'running' }])
})

it('clears a kept state when the connection closes while the list is away, and stays clear on return', async () => {
  const { liveStates, fake, polls, shown } = setup()
  fake.open()
  const away = liveStates.watch(testHost.id)
  await tick()
  expect(shown()).toEqual({ s1: 'running' })

  away()
  fake.drop()
  expect(shown()).toEqual({})
  await tick(LIVE_POLL_MS * 3)
  expect(polls()).toBe(1)

  liveStates.watch(testHost.id)
  await tick(LIVE_POLL_MS * 3)
  expect(shown()).toEqual({})
  expect(polls()).toBe(1)
})

it('polls only while the connection is open, and at once when it reopens', async () => {
  const { liveStates, fake, polls, shown } = setup()
  liveStates.watch(testHost.id)
  await tick(LIVE_POLL_MS * 3)
  expect(polls()).toBe(0)
  fake.open()
  await tick()
  expect(polls()).toBe(1)

  fake.drop()
  expect(shown()).toEqual({})
  await tick(LIVE_POLL_MS * 3)
  expect(polls()).toBe(1)

  fake.open()
  await tick()
  expect(polls()).toBe(2)
  expect(shown()).toEqual({ s1: 'running' })
})

it('polls only while the app is in the foreground, long before the connection stops', async () => {
  const { connections, liveStates, fake, polls } = setup()
  const lifecycle = createLifecycle(connections, liveStates)
  liveStates.watch(testHost.id)
  fake.open()
  await tick()

  lifecycle.activity('background')
  await tick(BACKGROUND_STOP_MS - 1)
  expect(polls()).toBe(1)
  lifecycle.activity('active')
  await tick()
  expect(polls()).toBe(2)

  // Desktop's window, hidden and shown.
  lifecycle.shown(false)
  await tick(LIVE_POLL_MS * 3)
  expect(polls()).toBe(2)
  lifecycle.shown(true)
  await tick()
  expect(polls()).toBe(3)
  lifecycle.dispose()
})

it('drops the answer of a poll that has since stopped', async () => {
  const { liveStates, fake, shown } = setup()
  const answer = Promise.withResolvers<unknown>()
  fake.answer('session.active_list', () => answer.promise)
  const release = liveStates.watch(testHost.id)
  fake.open()
  release()
  answer.resolve({ sessions: [{ session_key: 's1', status: 'working' }] })
  await tick(LIVE_POLL_MS * 3)
  expect(shown()).toEqual({})
  expect(vi.getTimerCount()).toBe(0)
})

it('stops with its stores, leaving no timer', async () => {
  const { liveStates, stop, fake, polls } = setup()
  liveStates.watch(testHost.id)
  fake.open()
  await tick()
  stop()
  await tick(LIVE_POLL_MS * 3)
  expect(polls()).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('asks at once on refresh, and again after a request that was already out', async () => {
  const { liveStates, fake, polls, shown } = setup()
  liveStates.refresh()
  liveStates.watch(testHost.id)
  const first = Promise.withResolvers<unknown>()
  fake.answer('session.active_list', () => first.promise)
  fake.open()
  expect(polls()).toBe(1)

  liveStates.refresh()
  expect(polls()).toBe(1)
  fake.answer('session.active_list', () => ({ sessions: [{ session_key: 's1', status: 'waiting' }] }))
  first.resolve({ sessions: [] })
  await tick()
  expect(polls()).toBe(2)
  expect(shown()).toEqual({ s1: 'needsYou' })

  liveStates.refresh()
  expect(polls()).toBe(3)
  await tick()
  expect(vi.getTimerCount()).toBe(1)
})
