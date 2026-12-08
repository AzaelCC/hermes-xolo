import { describe, expect, it, vi } from 'vitest'
import { createDesktopBrowserLauncher, desktopRandom } from './platform-adapters'

describe('desktop platform adapters', () => {
  it('uses cryptographic random bytes and SHA-256', async () => {
    const bytes = desktopRandom.bytes(32)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(bytes).toHaveLength(32)
    expect(desktopRandom.bytes(32)).not.toEqual(bytes)
    expect(Buffer.from(await desktopRandom.sha256(Buffer.from('abc'))).toString('hex')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
    expect(desktopRandom.bytes(0)).toHaveLength(0)
  })

  it('launches the system browser without awaiting its result, and close is a no-op', async () => {
    let failLaunch!: (error: Error) => void
    const launched = new Promise<void>((_resolve, reject) => { failLaunch = reject })
    const openExternal = vi.fn(() => launched)
    const browser = createDesktopBrowserLauncher(openExternal)
    expect(browser.open('https://host.test/auth')).toBeUndefined()
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('https://host.test/auth')
    expect(browser.close()).toBeUndefined()
    failLaunch(new Error('Could not open browser'))
    await Promise.resolve()
  })
})
