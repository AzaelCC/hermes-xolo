// Spike #22 item 2 on mobile: browser sign-in with PKCE and a loopback redirect (ADR 0004, design
// 0001 §4.2). Hermes accepts only an IP-literal loopback redirect (RFC 8252 §8.3), so the app runs a
// one-shot HTTP receiver on 127.0.0.1 (native module) while the browser signs in. Platform pieces are
// injected so Android, iOS and the tests run this same code. Throwaway code.

export interface LoopbackReceiver {
  /** Binds 127.0.0.1 on a free port; every request is answered with `page`. Returns the port. */
  start(page: string): Promise<number>
  /** The request target (path and query) of the next request, or rejects after `timeoutMs`. */
  next(timeoutMs: number): Promise<string>
  stop(): void
}

export interface LoopbackSignInDeps {
  receiver: LoopbackReceiver
  randomBytes: (n: number) => Uint8Array
  sha256: (data: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>
  openBrowser: (url: string) => void
  closeBrowser: () => void
  postJson: (url: string, body: unknown) => Promise<{ status: number; body: string }>
  log: (line: string) => void
  timeoutMs?: number
}

export const SIGNED_IN_PAGE = '<!doctype html><meta charset="utf-8"><title>Xolo</title><p>Signed in. You can return to Xolo.</p>'

export function base64url(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += alphabet[(n >> 18) & 63]! + alphabet[(n >> 12) & 63]!
    if (i + 1 < bytes.length) out += alphabet[(n >> 6) & 63]!
    if (i + 2 < bytes.length) out += alphabet[n & 63]!
  }
  return out
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Reads a request target. Returns undefined for requests that are not the callback (e.g. favicon). */
export function parseCallback(target: string, state: string): { code: string } | undefined {
  const url = new URL(target, 'http://127.0.0.1')
  if (url.pathname !== '/callback') return undefined
  if (!sameString(url.searchParams.get('state') ?? '', state)) throw new Error('sign-in state mismatch')
  const code = url.searchParams.get('code')
  if (!code) throw new Error(`sign-in refused: ${url.searchParams.get('error') ?? 'no code'}`)
  return { code }
}

export async function signInWithLoopback(baseUrl: string, provider: string, deps: LoopbackSignInDeps): Promise<string> {
  const base = baseUrl.replace(/\/+$/, '')
  const verifier = base64url(deps.randomBytes(32))
  const challenge = base64url(await deps.sha256(new TextEncoder().encode(verifier)))
  const state = base64url(deps.randomBytes(16))
  const deadline = Date.now() + (deps.timeoutMs ?? 10 * 60_000)

  const port = await deps.receiver.start(SIGNED_IN_PAGE)
  let code: string
  try {
    const authorize = new URL(`${base}/auth/native/authorize`)
    authorize.search = new URLSearchParams({
      provider,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      redirect_uri: `http://127.0.0.1:${port}/callback`,
      state
    }).toString()
    deps.log(`loopback receiver on 127.0.0.1:${port}; opening the browser`)
    deps.openBrowser(authorize.toString())
    for (;;) {
      const left = deadline - Date.now()
      if (left <= 0) throw new Error('sign-in timed out')
      const got = parseCallback(await deps.receiver.next(left), state)
      if (got) {
        code = got.code
        break
      }
    }
  } finally {
    deps.receiver.stop()
  }
  deps.closeBrowser()

  deps.log('callback received, redeeming code')
  const res = await deps.postJson(`${base}/auth/native/token`, { code, code_verifier: verifier })
  if (res.status !== 200) throw new Error(`token exchange HTTP ${res.status}`)
  const body = JSON.parse(res.body) as { access_token?: string; expires_at?: unknown; provider?: string }
  if (!body.access_token) throw new Error('no access_token in token response')
  deps.log(`SIGN-IN: PASS (provider ${String(body.provider)}, expires_at ${String(body.expires_at)})`)
  return body.access_token
}
