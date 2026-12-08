// Design 0001 §3.2: the only cleartext gate. The platforms are configured to allow plain HTTP and
// rely on this check, so it runs on every URL before a request is sent or a socket is dialled.

const SECURE_SCHEMES = new Set(['https:', 'wss:'])
const CLEARTEXT_SCHEMES = new Set(['http:', 'ws:'])
const LOCAL_SUFFIXES = ['.local', '.home.arpa', '.ts.net']

/**
 * Whether a request to `url` may be sent: always for `https:` and `wss:`; for `http:` and `ws:`
 * only when the host opted in and its host name is local ({@link isLocalHostName}). Any other
 * scheme, or a URL that does not parse, is refused.
 */
export function isTransportAllowed(url: string, allowCleartext: boolean): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (SECURE_SCHEMES.has(parsed.protocol)) return true
  return CLEARTEXT_SCHEMES.has(parsed.protocol) && allowCleartext && isLocalHostName(parsed.hostname)
}

/**
 * Whether a host name qualifies for cleartext once the user opts in: an IP literal that is
 * loopback, private LAN (10/8, 172.16/12, 192.168/16, fc00::/7, fe80::/10) or Tailscale CGNAT
 * (100.64.0.0/10); or `localhost`, a single-label name, or a name under `.local`, `.home.arpa` or
 * `.ts.net`. Takes a URL's `hostname`: IPv6 in brackets, IPv4 in dotted decimal. Names are not
 * resolved (React Native has no DNS API); the opt-in guards against a local name that resolves
 * somewhere public.
 */
export function isLocalHostName(hostname: string): boolean {
  const host = hostname.toLowerCase()
  if (host.startsWith('[') && host.endsWith(']')) {
    const ipv6 = parseIpv6(host.slice(1, -1))
    return ipv6 !== null && isLocalIpv6(ipv6)
  }
  // A URL parser normalises every IPv4 form (0x7f.1, 2130706433) to dotted decimal. A name whose
  // last label is a number is an IPv4 address in some form, so anything that is not dotted
  // decimal by now is refused rather than read as a single-label name.
  const name = host.endsWith('.') ? host.slice(0, -1) : host
  const labels = name.split('.')
  const last = labels[labels.length - 1] ?? ''
  if (/^(\d+|0x[0-9a-f]*)$/.test(last)) {
    const ipv4 = parseIpv4(name)
    return ipv4 !== null && isLocalIpv4(ipv4)
  }
  // A URL parser gives names in lower-case ASCII, punycode for anything else.
  if (!labels.every(label => /^[a-z0-9_-]+$/.test(label))) return false
  if (labels.length === 1) return true // localhost, or a single-label name such as nas
  return LOCAL_SUFFIXES.some(suffix => name.endsWith(suffix) && name.length > suffix.length)
}

function parseIpv4(text: string): number[] | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  const octets = parts.map(part => (/^(0|[1-9]\d{0,2})$/.test(part) ? Number(part) : NaN))
  return octets.every(octet => octet <= 255) ? octets : null
}

function isLocalIpv4([a = -1, b = -1]: number[]): boolean {
  return (
    a === 127 || // loopback 127/8
    a === 10 || // 10/8
    (a === 172 && b >= 16 && b <= 31) || // 172.16/12
    (a === 192 && b === 168) || // 192.168/16
    (a === 100 && b >= 64 && b <= 127) // Tailscale CGNAT 100.64/10
  )
}

/** The eight 16-bit groups of an IPv6 address, or null. Dotted IPv4 tails are not accepted. */
function parseIpv6(text: string): number[] | null {
  const halves = text.split('::')
  if (halves.length > 2) return null
  const groups = halves.map(half => (half === '' ? [] : half.split(':')))
  const [head = [], tail = []] = groups
  const count = head.length + tail.length
  if (halves.length === 1 ? count !== 8 : count > 7) return null
  const all = [...head, ...Array<string>(8 - count).fill('0'), ...tail]
  if (!all.every(group => /^[0-9a-f]{1,4}$/.test(group))) return null
  return all.map(group => parseInt(group, 16))
}

function isLocalIpv6(groups: number[]): boolean {
  const first = groups[0] ?? 0
  const loopback = groups.slice(0, 7).every(group => group === 0) && groups[7] === 1
  return (
    loopback || // ::1
    (first & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (first & 0xffc0) === 0xfe80 // link-local fe80::/10
  )
}
