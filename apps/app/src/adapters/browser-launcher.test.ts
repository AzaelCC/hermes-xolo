import { describe, expect, it, vi } from 'vitest'

const webBrowser = vi.hoisted(() => ({
  openBrowserAsync: vi.fn(async (_url: string) => ({ type: 'opened' })),
  // Android's native module returns undefined, despite the type saying Promise.
  dismissBrowser: vi.fn((): Promise<{ type: 'dismiss' }> | undefined => undefined)
}))

vi.mock('expo-web-browser', () => webBrowser)

import { mobileBrowserLauncher } from './browser-launcher'

describe('mobileBrowserLauncher', () => {
  it('closes when dismissBrowser() returns undefined', () => {
    webBrowser.dismissBrowser.mockClear()

    expect(() => mobileBrowserLauncher.close()).not.toThrow()
    expect(webBrowser.dismissBrowser).toHaveBeenCalledOnce()
  })

  it('opens without letting a failed launch escape as an unhandled rejection', async () => {
    webBrowser.openBrowserAsync.mockClear()
    webBrowser.openBrowserAsync.mockRejectedValueOnce(new Error('no browser'))
    mobileBrowserLauncher.open('https://host.example/auth')

    await Promise.resolve()
    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith('https://host.example/auth')
  })
})
