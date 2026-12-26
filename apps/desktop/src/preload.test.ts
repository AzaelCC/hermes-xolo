import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUTH_STATE_CHANNEL, CHANGE_CHANNEL, INVOKE_CHANNEL, REGISTER_PREVIEW_CHANNEL, RELEASE_PREVIEW_CHANNEL,
  OPEN_LINK_CHANNEL, RESUME_CHANNEL
} from './channels'

type Listener = (event: unknown, ...args: unknown[]) => void

const electron = vi.hoisted(() => {
  const listeners = new Map<string, Set<(event: unknown, ...args: unknown[]) => void>>()
  return {
    listeners,
    exposed: [] as Array<[string, unknown]>,
    contextBridge: { exposeInMainWorld: (key: string, api: unknown) => { electron.exposed.push([key, api]) } },
    ipcRenderer: {
      invoke: vi.fn(async (..._args: unknown[]) => ({ ok: true, value: [] })),
      on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
        const set = listeners.get(channel) ?? new Set()
        set.add(listener)
        listeners.set(channel, set)
      },
      removeListener: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
        listeners.get(channel)?.delete(listener)
      }
    }
  }
})

vi.mock('electron', () => ({ contextBridge: electron.contextBridge, ipcRenderer: electron.ipcRenderer }))

async function loadBridge() {
  vi.resetModules()
  electron.exposed.length = 0
  electron.listeners.clear()
  await import('./preload')
  expect(electron.exposed).toHaveLength(1)
  const [key, api] = electron.exposed[0]!
  return { key, api: api as Record<string, (...args: unknown[]) => unknown> }
}

function send(channel: string, ...args: unknown[]) {
  const event = { sender: { send: () => {} }, ports: [] }
  for (const listener of electron.listeners.get(channel) ?? []) (listener as Listener)(event, ...args)
}

beforeEach(() => { electron.ipcRenderer.invoke.mockClear() })

describe('preload', () => {
  it('exposes the bridge, and nothing else, as window.xoloDesktop', async () => {
    const { key, api } = await loadBridge()
    expect(key).toBe('xoloDesktop')
    expect(Object.keys(api).sort()).toEqual([
      'invoke', 'onAuthState', 'onChange', 'onResume', 'openLink', 'platform', 'registerPreview', 'releasePreview'
    ])
    expect(api.platform).toBe(process.platform)
    for (const name of ['invoke', 'onAuthState', 'onChange', 'onResume', 'openLink', 'registerPreview', 'releasePreview']) {
      expect(typeof api[name]).toBe('function')
    }
  })

  it('sends every call on the one invoke channel', async () => {
    const { api } = await loadBridge()
    await expect(api.invoke!('hosts.list', [])).resolves.toEqual({ ok: true, value: [] })
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(INVOKE_CHANNEL, 'hosts.list', [])
  })

  it.each([
    ['registerPreview', REGISTER_PREVIEW_CHANNEL, '<!doctype html>'],
    ['releasePreview', RELEASE_PREVIEW_CHANNEL, 'xolo-preview://frame/page-1'],
    ['openLink', OPEN_LINK_CHANNEL, 'https://example.com']
  ])('%s crosses on its own channel, with one argument', async (name, channel, value) => {
    const { api } = await loadBridge()
    await api[name]!(value)
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(channel, value)
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['onChange', CHANGE_CHANNEL, [], []],
    ['onResume', RESUME_CHANNEL, [], []],
    ['onAuthState', AUTH_STATE_CHANNEL, ['host-1', { kind: 'signedOut' }], ['host-1', { kind: 'signedOut' }]]
  ])('%s passes the event’s data but never Electron’s event, and unsubscribes', async (name, channel, sent, received) => {
    const { api } = await loadBridge()
    const handler = vi.fn()
    const stop = api[name]!(handler) as () => void
    send(channel, ...sent, 'extra')
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0]).toEqual(received)
    stop()
    expect(electron.listeners.get(channel)?.size).toBe(0)
    send(channel, ...sent)
    expect(handler).toHaveBeenCalledTimes(1)
  })
})
