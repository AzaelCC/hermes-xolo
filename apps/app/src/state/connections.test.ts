import { expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { createConnectionsStore } from './connections'

function setup() {
  const fake = fakeAppApi()
  const platform = fakePlatform()
  const connections = createConnectionsStore(fake.api, platform.platform.buildGateway)
  const stop = connections.start()
  return { ...fake, platform, connections, stop }
}

it('gives the bar its row, with the retry deadline it recorded', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date(2026, 11, 12, 12, 0, 0))
    const { connections, platform } = setup()
    connections.acquire(testHost.id)
    const fake = platform.latest()
    expect(connections.bar(testHost.id, 'Test host', false, Date.now())).toBeUndefined()

    vi.advanceTimersByTime(1_000)
    expect(connections.bar(testHost.id, 'Test host', false, Date.now())?.kind).toBe('connecting')

    fake.drop()
    expect(connections.bar(testHost.id, 'Test host', false, Date.now())?.text)
      .toBe('Can’t reach Test host. Retrying in 1\u00A0s.')
    vi.advanceTimersByTime(1_000)
    expect(connections.bar(testHost.id, 'Test host', false, Date.now())?.text)
      .toBe('Can’t reach Test host. Retrying in 0\u00A0s.')

    connections.network(false)
    expect(connections.bar(testHost.id, 'Test host', false, Date.now())?.text).toBe('Offline.')

    fake.open()
    expect(connections.bar(testHost.id, 'Test host', true, Date.now())).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})

it('builds one started connection per host and mirrors its state', () => {
  const { connections, platform, host, stop } = setup()

  const { gateway } = connections.acquire(testHost.id)
  expect(connections.acquire(testHost.id).gateway).toBe(gateway)
  expect(platform.built).toHaveLength(1)
  expect(platform.latest().host).toBe(host)
  expect(platform.latest().gateway.start).toHaveBeenCalledOnce()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'connecting', attempt: 1 })
  platform.latest().open()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'open' })

  stop()
  expect(platform.latest().gateway.stop).toHaveBeenCalledOnce()
  expect(connections.current(testHost.id)).toBeUndefined()
})

it('replaces a stopped connection on resume and ignores the old one afterwards', () => {
  const { connections, platform } = setup()
  connections.acquire(testHost.id)
  const first = platform.latest()
  first.open()
  const replaced = vi.fn()
  connections.onReplaced(replaced)

  connections.suspend()
  expect(first.gateway.stop).toHaveBeenCalledOnce()
  connections.wake()
  expect(first.gateway.wake).not.toHaveBeenCalled()

  connections.resume()
  const second = platform.latest()
  expect(second).not.toBe(first)
  expect(replaced).toHaveBeenCalledExactlyOnceWith(testHost.id, second.gateway)
  expect(second.gateway.start).toHaveBeenCalledOnce()
  first.open()
  expect(connections.getState().byHost.get(testHost.id)?.kind).toBe('connecting')

  connections.wake()
  expect(second.gateway.wake).toHaveBeenCalledOnce()
})

it('starts a connection again once its host is signed in', () => {
  const { connections, platform, emitAuth } = setup()
  connections.acquire(testHost.id)
  const fake = platform.latest()
  fake.setState({ kind: 'signInRequired' })
  fake.gateway.start.mockClear()

  emitAuth(testHost.id, { kind: 'signedIn', identity: { userId: 'tester', provider: 'basic' } })
  expect(fake.gateway.start).toHaveBeenCalledOnce()
})

it.each(['signedOut', 'expired'] as const)('closes the socket and holds sign-in after %s', kind => {
  const { connections, platform, emitAuth } = setup()
  connections.acquire(testHost.id)
  const first = platform.latest()
  first.open()
  const replaced = vi.fn()
  connections.onReplaced(replaced)

  emitAuth(testHost.id, { kind })

  expect(first.gateway.stop).toHaveBeenCalledOnce()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'signInRequired' })
  const second = platform.latest()
  expect(second).not.toBe(first)
  expect(second.gateway.start).not.toHaveBeenCalled()
  expect(replaced).toHaveBeenCalledExactlyOnceWith(testHost.id, second.gateway)

  // The held connection connects on the next sign-in without the screen acquiring it again.
  emitAuth(testHost.id, { kind: 'signedIn', identity: { userId: 'tester', provider: 'basic' } })
  expect(second.gateway.start).toHaveBeenCalledOnce()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'connecting', attempt: 1 })
})

it('holds a reconnecting connection for sign-in when its sign-in expires', () => {
  const { connections, platform, emitAuth } = setup()
  connections.acquire(testHost.id)
  const first = platform.latest()
  first.open()
  first.drop()
  expect(connections.getState().byHost.get(testHost.id)?.kind).toBe('waiting')

  emitAuth(testHost.id, { kind: 'expired' })

  expect(first.gateway.stop).toHaveBeenCalledOnce()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'signInRequired' })
  const second = platform.latest()
  expect(second).not.toBe(first)
  expect(second.gateway.start).not.toHaveBeenCalled()
})

it('closes and holds a suspended connection on sign-out, then connects it on sign-in', () => {
  const { connections, platform, emitAuth } = setup()
  connections.acquire(testHost.id)
  const first = platform.latest()
  first.open()
  connections.suspend()

  // The sign-out arrives while suspended: the held connection stays closed, not reconnecting.
  emitAuth(testHost.id, { kind: 'signedOut' })
  const second = platform.latest()
  expect(second).not.toBe(first)
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'signInRequired' })

  connections.resume()
  expect(second.gateway.start).not.toHaveBeenCalled()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'signInRequired' })

  emitAuth(testHost.id, { kind: 'signedIn', identity: { userId: 'tester', provider: 'basic' } })
  expect(second.gateway.start).toHaveBeenCalledOnce()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'connecting', attempt: 1 })
})

it('connects a held connection on resume when the host signed in while suspended', () => {
  const { connections, platform, emitAuth } = setup()
  connections.acquire(testHost.id)
  platform.latest().open()
  connections.suspend()

  emitAuth(testHost.id, { kind: 'signedOut' })
  const held = platform.latest()
  emitAuth(testHost.id, { kind: 'signedIn', identity: { userId: 'tester', provider: 'basic' } })
  expect(held.gateway.start).not.toHaveBeenCalled()

  connections.resume()
  expect(held.gateway.start).toHaveBeenCalledOnce()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'connecting', attempt: 1 })
})

it('leaves a replacement held for sign-in when the host settings change meanwhile', async () => {
  const { connections, platform, emitAuth, setHosts } = setup()
  connections.acquire(testHost.id)
  await new Promise(resolve => setTimeout(resolve, 0))
  emitAuth(testHost.id, { kind: 'expired' })

  setHosts([{ ...testHost, baseUrl: 'https://moved.example.test' }])
  await vi.waitFor(() => expect(platform.built).toHaveLength(3))
  const rebuilt = platform.latest()
  expect(rebuilt.gateway.start).not.toHaveBeenCalled()
  expect(connections.getState().byHost.get(testHost.id)).toEqual({ kind: 'signInRequired' })
})

it('declines approval and clarify events once, and reports them', async () => {
  const { connections, platform } = setup()
  connections.acquire(testHost.id)
  const fake = platform.latest()
  fake.open()
  const answered: unknown[] = []
  fake.answer('approval.respond', params => { answered.push(params); return { status: 'resolved' } })
  fake.answer('clarify.respond', params => { answered.push(params); return { status: 'resolved' } })
  const declined = vi.fn()
  connections.onDeclined(declined)

  const approval = { prompt_id: 'p1', execution_generation: 3, kind: 'approval', command: 'rm -rf /' }
  fake.emit({ type: 'approval.request', session_id: 'run-1', payload: approval })
  fake.emit({ type: 'approval.request', session_id: 'run-1', payload: approval })
  fake.emit({ type: 'clarify.request', session_id: 'run-1', payload: { prompt_id: 'c1', execution_generation: 3, question: 'Which?' } })
  // Unreadable prompts are skipped.
  fake.emit({ type: 'approval.request', session_id: 'run-1', payload: { prompt_id: 'p2' } })
  await vi.waitFor(() => expect(answered).toHaveLength(2))

  expect(answered).toEqual([
    { session_id: 'run-1', execution_generation: 3, prompt_id: 'p1', choice: 'deny' },
    { session_id: 'run-1', execution_generation: 3, prompt_id: 'c1', answer: '' }
  ])
  expect(declined.mock.calls).toEqual([
    [testHost.id, { sessionId: 'run-1', kind: 'approval' }],
    [testHost.id, { sessionId: 'run-1', kind: 'clarify' }]
  ])
})

it('declines a prompt again after its answer failed to send', async () => {
  const { connections, platform } = setup()
  connections.acquire(testHost.id)
  const fake = platform.latest()
  const declined = vi.fn()
  connections.onDeclined(declined)
  const prompt = { kind: 'approval' as const, promptId: 'p1', executionGeneration: 1 }

  // Not connected: the answer fails, so the next snapshot's copy is declined again.
  connections.decline(testHost.id, 'run-1', prompt)
  expect(fake.request).toHaveBeenCalledOnce()
  // Let the refused answer settle.
  await new Promise(resolve => setTimeout(resolve, 0))
  fake.open()
  fake.answer('approval.respond', () => ({ status: 'resolved' }))
  connections.decline(testHost.id, 'run-1', prompt)
  expect(fake.request).toHaveBeenCalledTimes(2)
  expect(declined).toHaveBeenCalledTimes(2)
})

it('declines approval and clarify server requests and leaves the others to the channel', () => {
  const { connections, platform } = setup()
  connections.acquire(testHost.id)
  const fake = platform.latest()
  const declined = vi.fn()
  connections.onDeclined(declined)

  const approval = fake.serverRequest('approval', { session_id: 'run-1', request_id: 'r1', command: 'ls' })
  expect(approval.handled).toBe(true)
  expect(approval.respond).toHaveBeenCalledExactlyOnceWith({ choice: 'deny' })
  const clarify = fake.serverRequest('clarify', { session_id: 'run-1', questions: [] })
  expect(clarify.respond).toHaveBeenCalledExactlyOnceWith({ outcome: 'cancelled' })
  expect(fake.serverRequest('sudo', { session_id: 'run-1' }).handled).toBe(false)
  expect(declined.mock.calls).toEqual([
    [testHost.id, { sessionId: 'run-1', kind: 'approval' }],
    [testHost.id, { sessionId: 'run-1', kind: 'clarify' }]
  ])
})

it('closes a connection when the last screen holding it lets go', () => {
  const { connections, platform } = setup()
  const first = connections.acquire(testHost.id)
  const second = connections.acquire(testHost.id)
  const fake = platform.latest()

  first.release()
  first.release()
  expect(fake.gateway.stop).not.toHaveBeenCalled()
  second.release()
  expect(fake.gateway.stop).toHaveBeenCalledOnce()
  expect(connections.current(testHost.id)).toBeUndefined()
  expect(connections.getState().byHost.has(testHost.id)).toBe(false)

  connections.acquire(testHost.id)
  expect(platform.built).toHaveLength(2)
})

it('closes the connection of a removed host and rebuilds one whose settings changed', async () => {
  const { connections, platform, setHosts } = setup()
  const other = { ...testHost, id: 'other-host', baseUrl: 'https://other.example.test' }
  setHosts([testHost, other])
  connections.acquire(testHost.id)
  const kept = platform.latest()
  connections.acquire(other.id)
  const removed = platform.latest()
  // Let the store learn the settings each connection was built for.
  await vi.waitFor(() => expect(connections.getState().byHost.size).toBe(2))
  await new Promise(resolve => setTimeout(resolve, 0))
  const replaced = vi.fn()
  connections.onReplaced(replaced)

  setHosts([{ ...testHost, baseUrl: 'https://moved.example.test' }])
  await vi.waitFor(() => expect(removed.gateway.stop).toHaveBeenCalledOnce())
  expect(connections.current(other.id)).toBeUndefined()
  expect(connections.getState().byHost.has(other.id)).toBe(false)
  expect(kept.gateway.stop).toHaveBeenCalledOnce()
  const rebuilt = platform.latest()
  expect(rebuilt).not.toBe(kept)
  expect(rebuilt.gateway.start).toHaveBeenCalledOnce()
  expect(replaced).toHaveBeenCalledExactlyOnceWith(testHost.id, rebuilt.gateway)

  // A change that leaves the settings alone keeps the connection.
  setHosts([{ ...testHost, baseUrl: 'https://moved.example.test', displayName: 'Renamed' }])
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(rebuilt.gateway.stop).not.toHaveBeenCalled()
})
