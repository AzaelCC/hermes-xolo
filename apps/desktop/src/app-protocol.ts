import path from 'node:path'

/** The renderer's origin. Hermes Agent's socket gate admits this non-web scheme (ADR 0005, item 3). */
export const APP_ORIGIN = 'app://xolo'

/**
 * The Content-Security-Policy for every app:// response. Scripts come only from the app itself.
 * react-native-web injects style tags, hence inline styles. The gateway socket is the renderer's
 * only connection; HTTP to a host goes through main (design 0001 §7). Only registered preview
 * pages may be framed, from their own scheme, which carries no policy (design 0005 §6.7).
 */
export const CONTENT_SECURITY_POLICY = [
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
  "frame-src xolo-preview:"
].join('; ')

/** Whether a frame showing `url` is the app's own page: the only sender main answers. */
export function isAppUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}` === APP_ORIGIN && parsed.username === '' && parsed.password === ''
  } catch {
    return false
  }
}

/**
 * The file under `webRoot` that an `app://xolo/…` request asks for, or `null` if the request is for
 * another host, or its decoded path has a `..` segment, a backslash or a NUL, or would leave `webRoot`. A path without an extension is a client-side route and gets
 * `index.html`.
 */
export function resolveAppFile(webRoot: string, requestUrl: string): string | null {
  let url: URL
  let pathname: string
  try {
    url = new URL(requestUrl)
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return null
  }
  if (`${url.protocol}//${url.host}` !== APP_ORIGIN) return null
  if (pathname.includes('\0') || pathname.includes('\\')) return null
  if (pathname.split('/').includes('..')) return null
  const relative = path.posix.normalize(pathname).replace(/^\/+/, '')
  const target = relative === '' || path.posix.extname(relative) === '' ? 'index.html' : relative
  const file = path.resolve(webRoot, target)
  const inside = path.relative(webRoot, file)
  if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) return null
  return file
}
