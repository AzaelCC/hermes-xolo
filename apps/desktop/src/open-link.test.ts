import { expect, it, vi } from 'vitest'
import { openSafeLink } from './open-link'
import { createDesktopBrowserLauncher } from './platform-adapters'

it.each(['https://example.com/a', 'http://example.com', 'mailto:ops@example.com'])('hands %s to the system', url => {
  const openExternal = vi.fn(async () => {})
  openSafeLink(createDesktopBrowserLauncher(openExternal), url)
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(url)
})

it.each<unknown>(['file:///etc/passwd', 'javascript:alert(1)', 'smb://host/share', 'app://xolo/', '', undefined, {}])(
  'refuses %j', url => {
    const openExternal = vi.fn(async () => {})
    openSafeLink(createDesktopBrowserLauncher(openExternal), url)
    expect(openExternal).not.toHaveBeenCalled()
  }
)
