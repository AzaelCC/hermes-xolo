import { describe, expect, it, vi } from 'vitest'
import { desktopAppApi, desktopHostFiles, readDesktopBridge } from './bridge'

function bridge() {
  return {
    platform: 'darwin',
    invoke: vi.fn(async () => ({ ok: true, value: [{ id: 'h', displayName: 'Host' }] })),
    onChange: vi.fn(() => () => {}),
    onAuthState: vi.fn(() => () => {}),
    onResume: vi.fn(() => () => {}),
    registerPreview: vi.fn(async () => 'xolo-preview://frame/a'),
    releasePreview: vi.fn(async () => {}),
    openLink: vi.fn(async () => {})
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
    ['for a bridge missing a function', { xoloDesktop: { ...bridge(), onResume: undefined } }],
    ['for a bridge missing a preview method', { xoloDesktop: { ...bridge(), registerPreview: undefined } }],
    ['for a bridge that cannot open links', { xoloDesktop: { ...bridge(), openLink: undefined } }]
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

describe('desktopHostFiles', () => {
  it('reaches main through the files route and checks the reply', async () => {
    const value = {
      ok: true, dataUrl: 'data:image/png;base64,aGVsbG8=', name: 'a.png', mimeType: 'image/png', size: 5
    }
    const exposed = { ...bridge(), invoke: vi.fn(async () => ({ ok: true, value })) }
    const files = desktopHostFiles('host-1', { xoloDesktop: exposed })
    expect(await files?.image('/work/a.png')).toEqual(value)
    expect(exposed.invoke).toHaveBeenCalledWith('files', ['host-1', 'image', ['/work/a.png']])
  })

  it('is undefined outside the desktop app', () => {
    expect(desktopHostFiles('host-1', {})).toBeUndefined()
  })
})
