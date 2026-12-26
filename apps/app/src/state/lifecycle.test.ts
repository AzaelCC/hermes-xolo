import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { createConnectionsStore } from './connections'
import { appActivity, BACKGROUND_STOP_MS, createLifecycle } from './lifecycle'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function fakeConnections() {
  return { suspend: vi.fn(), resume: vi.fn(), wake: vi.fn(), network: vi.fn() }
}

const fakeScreen = () => ({ foreground: vi.fn() })

describe('mobile', () => {
  it('reports the foreground at once, and only on a change', () => {
    const screen = fakeScreen()
    const lifecycle = createLifecycle(fakeConnections(), screen)
    lifecycle.activity('active')
    lifecycle.activity('background')
    lifecycle.activity('background')
    lifecycle.activity('active')
    expect(screen.foreground.mock.calls).toEqual([[false], [true]])
  })

  it('keeps the connection through a background shorter than 30 s, and wakes it on return', () => {
    const connections = fakeConnections()
    const lifecycle = createLifecycle(connections, fakeScreen())

    lifecycle.activity('background')
    vi.advanceTimersByTime(BACKGROUND_STOP_MS - 1)
    lifecycle.activity('active')
    vi.advanceTimersByTime(BACKGROUND_STOP_MS)

    expect(connections.suspend).not.toHaveBeenCalled()
    expect(connections.resume).not.toHaveBeenCalled()
    expect(connections.wake).toHaveBeenCalledOnce()
  })

  it('stops the connection after 30 s in the background and rebuilds it on return', () => {
    const connections = fakeConnections()
    const lifecycle = createLifecycle(connections, fakeScreen())

    lifecycle.activity('background')
    vi.advanceTimersByTime(BACKGROUND_STOP_MS)
    expect(connections.suspend).toHaveBeenCalledOnce()

    // While stopped, nothing wakes it: a network return in the background changes nothing, but
    // the bar still learns the network is gone.
    lifecycle.network(false)
    lifecycle.network(true)
    expect(connections.wake).not.toHaveBeenCalled()
    expect(connections.network.mock.calls).toEqual([[false], [true]])

    lifecycle.activity('active')
    expect(connections.resume).toHaveBeenCalledOnce()
    expect(connections.wake).not.toHaveBeenCalled()
  })

  it('rebuilds on return after 30 s away even when the stop timer could not run', () => {
    // React Native on Android pauses JS timers in the background (JavaTimerManager.onHostPause):
    // the clock moves on while the stop timer waits.
    const connections = fakeConnections()
    const lifecycle = createLifecycle(connections, fakeScreen())

    lifecycle.activity('background')
    vi.setSystemTime(Date.now() + BACKGROUND_STOP_MS)
    lifecycle.activity('active')
    expect(connections.suspend).toHaveBeenCalledOnce()
    expect(connections.resume).toHaveBeenCalledOnce()
    expect(connections.wake).not.toHaveBeenCalled()

    // The cancelled timer does not stop the new connections later.
    vi.advanceTimersByTime(BACKGROUND_STOP_MS)
    expect(connections.suspend).toHaveBeenCalledOnce()

    lifecycle.activity('background')
    vi.setSystemTime(Date.now() + BACKGROUND_STOP_MS - 1)
    lifecycle.activity('active')
    expect(connections.suspend).toHaveBeenCalledOnce()
    expect(connections.wake).toHaveBeenCalledOnce()
  })

  it('wakes when the network comes back, not on the first report or a repeat', () => {
    const connections = fakeConnections()
    const lifecycle = createLifecycle(connections, fakeScreen())

    lifecycle.network(true)
    lifecycle.network(true)
    expect(connections.wake).not.toHaveBeenCalled()
    lifecycle.network(false)
    lifecycle.network(true)
    expect(connections.wake).toHaveBeenCalledOnce()
    expect(connections.network.mock.calls).toEqual([[true], [true], [false], [true]])
  })

  it('cancels a pending stop on dispose', () => {
    const connections = fakeConnections()
    const lifecycle = createLifecycle(connections, fakeScreen())
    lifecycle.activity('background')
    lifecycle.dispose()
    vi.advanceTimersByTime(BACKGROUND_STOP_MS)
    expect(connections.suspend).not.toHaveBeenCalled()
  })

  it('reads only active and background from AppState', () => {
    expect(appActivity('active')).toBe('active')
    expect(appActivity('background')).toBe('background')
    expect(appActivity('inactive')).toBeUndefined()
    expect(appActivity('unknown')).toBeUndefined()
  })
})

it('wakes on a desktop event unless the connections are stopped', () => {
  const connections = fakeConnections()
  const lifecycle = createLifecycle(connections, fakeScreen())
  lifecycle.wake()
  expect(connections.wake).toHaveBeenCalledOnce()
})

it('drives real connections: stop after 30 s, then a new started connection on return', () => {
  const { api } = fakeAppApi()
  const platform = fakePlatform()
  const connections = createConnectionsStore(api, platform.platform.buildGateway)
  const lifecycle = createLifecycle(connections, fakeScreen())
  connections.acquire(testHost.id)
  const first = platform.latest()
  first.open()

  lifecycle.activity('background')
  vi.advanceTimersByTime(BACKGROUND_STOP_MS - 1)
  expect(first.gateway.stop).not.toHaveBeenCalled()
  lifecycle.activity('active')
  expect(first.gateway.wake).toHaveBeenCalledOnce()

  lifecycle.activity('background')
  vi.advanceTimersByTime(BACKGROUND_STOP_MS)
  expect(first.gateway.stop).toHaveBeenCalledOnce()
  expect(connections.getState().byHost.get(testHost.id)?.kind).toBe('stopped')

  lifecycle.activity('active')
  expect(platform.built).toHaveLength(2)
  const second = platform.latest()
  expect(second.gateway.start).toHaveBeenCalledOnce()
  expect(connections.current(testHost.id)).toBe(second.gateway)
  expect(connections.getState().byHost.get(testHost.id)?.kind).toBe('connecting')
})
