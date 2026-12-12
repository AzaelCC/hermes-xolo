import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONTENT_SECURITY_POLICY, isAppUrl, resolveAppFile } from './app-protocol'

const root = path.resolve('/srv/web')

describe('resolveAppFile', () => {
  it.each([
    ['app://xolo/', 'index.html'],
    ['app://xolo/sessions/abc', 'index.html'],
    ['app://xolo/_expo/static/js/web/index.js', '_expo/static/js/web/index.js'],
    ['app://xolo/assets/a%20b.png', 'assets/a b.png'],
    ['app://xolo/x/../favicon.ico', 'favicon.ico']
  ])('%s serves %s', (url, file) => {
    expect(resolveAppFile(root, url)).toBe(path.join(root, file))
  })

  it.each([
    'app://other/index.html',
    'https://xolo/index.html',
    'app://xolo/..%2f..%2fetc%2fpasswd.txt',
    'app://xolo/a%5c..%5c..%5csecret.txt',
    'app://xolo/a%00.js',
    'app://xolo/%E0%A4%A.js'
  ])('refuses %s', url => {
    expect(resolveAppFile(root, url)).toBeNull()
  })

  it('keeps .. and %2e%2e inside the root: the URL parser resolves them first', () => {
    expect(resolveAppFile(root, 'app://xolo/../web2/x.js')).toBe(path.join(root, 'web2/x.js'))
    expect(resolveAppFile(root, 'app://xolo/%2e%2e/%2e%2e/etc/passwd.txt')).toBe(path.join(root, 'etc/passwd.txt'))
  })
})

describe('CONTENT_SECURITY_POLICY', () => {
  it('frames registered preview pages from their own scheme, and nothing else changed', () => {
    expect(CONTENT_SECURITY_POLICY.split('; ')).toEqual([
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self' ws: wss:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      'frame-src xolo-preview:'
    ])
  })
})

describe('isAppUrl', () => {
  it.each(['app://xolo/', 'app://xolo/index.html', 'app://xolo/hosts?x=1#y'])('accepts %s', url => {
    expect(isAppUrl(url)).toBe(true)
  })

  it.each([
    'app://xolo.evil/', 'app://other/', 'app://user@xolo/', 'https://xolo/', 'file:///index.html',
    'about:blank', 'devtools://devtools/', '', 'not a url'
  ])('refuses %s', url => {
    expect(isAppUrl(url)).toBe(false)
  })
})
