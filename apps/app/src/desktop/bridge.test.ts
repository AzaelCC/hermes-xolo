import { describe, expect, it, vi } from 'vitest'
import { desktopAppApi, readDesktopBridge } from './bridge'

function bridge() {
  return {
    platform: 'darwin',
    invoke: vi.fn(async () => ({ ok: true, value: [{ id: 'h', displayName: 'Host' }] })),
    onChange: vi.fn(() => () => {}),
    onAuthState: vi.fn(() => () => {}),
    onResume: vi.fn(() => () => {})
  }
}

describe('readDesktopBridge', () => {
  it('finds the bridge the preload exposed', () => {
    const exposed = bridge()
    expect(readDesktopBridge({ xoloDesktop: exposed })).toBe(exposed)
  })

  it.each<[string, object]>([
    ['outside the desktop app', {}],
    ['for a bridge that is not an object', { xoloDesktop: 'bridge' }],
    ['for a bridge without the platform', { xoloDesktop: { ...bridge(), platform: undefined } }],
    ['for a bridge missing a function', { xoloDesktop: { ...bridge(), onResume: undefined } }]
  ])('is undefined %s', (_name, scope) => {
    expect(readDesktopBridge(scope)).toBeUndefined()
  })

  it('reads the global scope by default', () => {
    expect(readDesktopBridge()).toBeUndefined()
  })
})

describe('desktopAppApi', () => {
  it('reaches main through the bridge', async () => {
    const exposed = bridge()
    const api = desktopAppApi({ xoloDesktop: exposed })
    expect(await api?.hosts.list()).toEqual([{ id: 'h', displayName: 'Host' }])
    expect(exposed.invoke).toHaveBeenCalledWith('hosts.list', [])
  })

  it('is undefined outside the desktop app', () => {
    expect(desktopAppApi({})).toBeUndefined()
  })
})
