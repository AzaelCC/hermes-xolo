// Spike #22 item 2: browser sign-in with PKCE and a loopback redirect (ADR 0004, design 0001 §4.2),
// run in Electron's main process. Throwaway code.
import { net, shell } from 'electron'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

const b64url = (buf: Buffer) => buf.toString('base64url')

export async function signInWithBrowser(baseUrl: string, provider: string, log: (line: string) => void): Promise<string> {
  const base = baseUrl.replace(/\/+$/, '')
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const state = b64url(randomBytes(16))

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== '/callback') {
        res.writeHead(404).end()
        return
      }
      const got = Buffer.from(url.searchParams.get('state') ?? '')
      const want = Buffer.from(state)
      const ok = got.length === want.length && timingSafeEqual(got, want)
      const codeParam = url.searchParams.get('code')
      res.writeHead(200, { 'content-type': 'text/html' }).end('<p>Signed in. Return to Xolo.</p>')
      server.close()
      clearTimeout(timer)
      if (!ok) reject(new Error('state mismatch'))
      else if (!codeParam) reject(new Error(`sign-in refused: ${url.searchParams.get('error') ?? 'no code'}`))
      else resolve(codeParam)
    })
    const timer = setTimeout(() => {
      server.close()
      reject(new Error('sign-in timed out'))
    }, 10 * 60_000)
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port
      const authorize = new URL(`${base}/auth/native/authorize`)
      authorize.search = new URLSearchParams({
        provider,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        redirect_uri: `http://127.0.0.1:${port}/callback`,
        state
      }).toString()
      log(`loopback receiver on 127.0.0.1:${port}; opening the system browser`)
      void shell.openExternal(authorize.toString())
    })
  })

  log('callback received, redeeming code')
  const res = await net.fetch(`${base}/auth/native/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier })
  })
  if (res.status !== 200) throw new Error(`token exchange HTTP ${res.status}`)
  const body = (await res.json()) as { access_token?: string; expires_at?: unknown; provider?: string }
  if (!body.access_token) throw new Error('no access_token in token response')
  log(`SIGN-IN: PASS (provider ${String(body.provider)}, expires_at ${String(body.expires_at)})`)
  return body.access_token
}
