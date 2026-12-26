import { Linking, Platform } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { openLink } from './open-link'

const open = vi.spyOn(Linking, 'openURL')
const platform = Platform.OS

afterEach(() => {
  open.mockReset()
  Platform.OS = platform
  vi.unstubAllGlobals()
})

it.each(['https://example.com/a', 'mailto:ops@example.com'])('opens %s on a phone', async url => {
  await openLink(url)
  expect(open).toHaveBeenCalledExactlyOnceWith(url)
})

it.each<unknown>(['file:///etc/passwd', 'javascript:alert(1)', 'tel:123', 'intent://x', 'sms:1', '', 1, undefined])(
  'refuses %j before the system sees it', async url => {
    await openLink(url as string)
    expect(open).not.toHaveBeenCalled()
  }
)

it('survives a phone with no app for the link', async () => {
  open.mockRejectedValue(new Error('No app'))
  await expect(openLink('mailto:ops@example.com')).resolves.toBeUndefined()
})

it('asks Electron’s main on desktop', async () => {
  Platform.OS = 'web'
  const bridgeOpen = vi.fn(async () => {})
  vi.stubGlobal('xoloDesktop', {
    platform: 'darwin', invoke: vi.fn(), onChange: vi.fn(), onAuthState: vi.fn(), onResume: vi.fn(),
    registerPreview: vi.fn(), releasePreview: vi.fn(), openLink: bridgeOpen
  })
  await openLink('https://example.com')
  await openLink('file:///etc/passwd')
  expect(bridgeOpen).toHaveBeenCalledExactlyOnceWith('https://example.com')
  expect(open).not.toHaveBeenCalled()
})
