import { describe, expect, it } from 'vitest'
import { isSafeLink } from './links'

describe('isSafeLink', () => {
  it.each(['http://example.com', 'https://example.com/a?b=1#c', 'HTTPS://EXAMPLE.COM', 'mailto:ops@example.com'])(
    'opens %s', url => { expect(isSafeLink(url)).toBe(true) }
  )

  it.each<unknown>([
    'javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://example.com',
    'tel:123', 'intent://x#Intent;end', 'xolo-preview://frame/a', 'app://xolo/', '//example.com', '/a', 'a.md',
    '#top', '', 'http:', 'https:///etc', 'mailto:', ' https://example.com', 'java\nscript:alert(1)',
    'https://example.com/a b', 'httpsx://example.com', undefined, null, 1, ['https://example.com']
  ])('refuses %j', url => { expect(isSafeLink(url)).toBe(false) })
})
