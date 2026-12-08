import { describe, expect, it } from 'vitest'
import { isLocalHostName, isTransportAllowed } from './cleartext'

// Every allowed range and name of §3.2, at its edges.
const LOCAL_HOSTS = [
  // loopback 127/8
  '127.0.0.1',
  '127.255.255.254',
  // 10/8
  '10.0.0.0',
  '10.255.255.255',
  // 172.16/12
  '172.16.0.0',
  '172.31.255.255',
  // 192.168/16
  '192.168.0.0',
  '192.168.255.255',
  // Tailscale CGNAT 100.64/10
  '100.64.0.0',
  '100.127.255.255',
  // IPv6 loopback, unique local fc00::/7, link-local fe80::/10
  '[::1]',
  '[0:0:0:0:0:0:0:1]',
  '[fc00::]',
  '[fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]',
  '[fe80::]',
  '[febf:ffff::1]',
  // names
  'localhost',
  'nas',
  'nas.',
  'nas.local',
  'router.home.arpa',
  'laptop.tail1234.ts.net',
  // other spellings a URL parser normalises to an allowed address or name
  'LOCALHOST',
  'NAS.Local',
  '0x7f.1',
  '2130706433',
  '[FE80::1]'
]

// The nearest neighbours outside each range and name.
const PUBLIC_HOSTS = [
  '126.255.255.255',
  '128.0.0.0',
  '9.255.255.255',
  '11.0.0.0',
  '172.15.255.255',
  '172.32.0.0',
  '192.167.255.255',
  '192.169.0.0',
  '100.63.255.255',
  '100.128.0.0',
  '[::]',
  '[::2]',
  '[fbff:ffff::1]',
  '[fe00::1]',
  '[fe7f:ffff::1]',
  '[fec0::1]',
  '[::ffff:192.168.1.1]',
  '[::ffff:7f00:1]',
  '8.8.8.8',
  '134744072', // 8.8.8.8 as one number
  'example.com',
  'local.example.com',
  'localhost.example.com',
  'nas.local.example.com',
  'home.arpa',
  'ts.net',
  'evil.ts.net.example.com',
  'nas.localhost.com',
  '10.0.0.1.nip.io'
]

describe('isTransportAllowed', () => {
  describe.each(['http', 'ws'])('%s:// with the opt-in', scheme => {
    it.each(LOCAL_HOSTS)('allows %s', host => {
      expect(isTransportAllowed(`${scheme}://${host}:8642/api`, true)).toBe(true)
    })
    it.each(PUBLIC_HOSTS)('refuses %s', host => {
      expect(isTransportAllowed(`${scheme}://${host}:8642/api`, true)).toBe(false)
    })
  })

  describe.each(['http', 'ws'])('%s:// without the opt-in', scheme => {
    it.each([...LOCAL_HOSTS, ...PUBLIC_HOSTS])('refuses %s', host => {
      expect(isTransportAllowed(`${scheme}://${host}/`, false)).toBe(false)
    })
  })

  describe.each(['https', 'wss'])('%s://', scheme => {
    it.each([...LOCAL_HOSTS, ...PUBLIC_HOSTS])('allows %s with or without the opt-in', host => {
      expect(isTransportAllowed(`${scheme}://${host}/`, false)).toBe(true)
      expect(isTransportAllowed(`${scheme}://${host}/`, true)).toBe(true)
    })
  })

  it.each(['ftp://192.168.1.1/', 'file:///etc/hosts', 'javascript:alert(1)', 'not a url', '', '//192.168.1.1/'])(
    'refuses %j',
    url => {
      expect(isTransportAllowed(url, true)).toBe(false)
    }
  )
})

describe('isLocalHostName', () => {
  it.each(['', '.', 'a..b', 'nas..local', '.local', '[]', '[::1', '[1::2::3]', '[12345::1]', '[::1:2:3:4:5:6:7:8]'])(
    'refuses the malformed %j',
    host => {
      expect(isLocalHostName(host)).toBe(false)
    }
  )
})
