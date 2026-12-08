// Design 0001 §4.2. Protocol reference: Hermes Agent's
// apps/desktop/electron/native-oauth.ts; implemented with platform-free adapters.
import type { BrowserLauncher, HttpTransport, LoopbackReceiver, Random } from './adapters'
import { parseTokenResponse } from './auth-session'
import type { Identity } from './auth-types'
import type { HostConfig } from './config'
import { type Credentials, signInFailed } from './credentials'
import { HermesError } from './errors'
import { hostUrl, sendRequest } from './request'
import { Secret } from './secret'

export const SIGN_IN_TIMEOUT_MS = 10 * 60_000
const PAGE = '<!doctype html><html><head><title>Xolo</title></head><body>Signed in, return to Xolo.</body></html>'
// A cancelled start() may still bind later. Do not let a new flow reuse that receiver yet.
const ACTIVE_RECEIVERS = new WeakSet<LoopbackReceiver>()
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** Base64url without platform globals (Buffer, btoa and Web Crypto are absent on mobile). */
function base64url(bytes: Uint8Array): string {
  let result = ''
  let bits = 0
  let count = 0
  for (const byte of bytes) {
    bits = (bits << 8) | byte
    count += 8
    while (count >= 6) {
      count -= 6
      result += ALPHABET[(bits >>> count) & 63]
    }
  }
  if (count > 0) result += ALPHABET[(bits << (6 - count)) & 63]
  return result
}

/** Fixed work for the expected state length; never short-circuits on a mismatched character. */
function sameState(candidate: string, expected: string): boolean {
  let difference = candidate.length ^ expected.length
  for (let index = 0; index < expected.length; ++index) {
    difference |= (candidate.charCodeAt(index) || 0) ^ expected.charCodeAt(index)
  }
  return difference === 0
}

export interface BrowserSignInAdapters {
  transport: HttpTransport
  receiver: LoopbackReceiver
  browser: BrowserLauncher
  random: Random
}

export async function signInWithBrowser(
  config: HostConfig,
  adapters: BrowserSignInAdapters,
  credentials: Credentials,
  provider: string | undefined,
  signal: AbortSignal,
  cancelled: () => boolean
): Promise<Identity> {
  const { receiver, browser, random, transport } = adapters
  if (ACTIVE_RECEIVERS.has(receiver)) throw signInFailed()
  ACTIVE_RECEIVERS.add(receiver)
  const controller = new AbortController()
  let failure: HermesError = signInFailed()
  let rejectCancellation: (error: HermesError) => void = () => {}
  const cancellation = new Promise<never>((_resolve, reject) => { rejectCancellation = reject })
  const cancel = () => {
    controller.abort()
    rejectCancellation(failure)
  }
  const deadline = Date.now() + SIGN_IN_TIMEOUT_MS
  const timer = setTimeout(() => { failure = new HermesError({ kind: 'timeout' }); cancel() }, SIGN_IN_TIMEOUT_MS)
  signal.addEventListener('abort', cancel, { once: true })
  const wait = <T>(work: Promise<T>) => Promise.race([work, cancellation])
  let starting: Promise<number> | undefined
  let started = false
  let opened = false
  const cleanup = () => {
    if (started) { started = false; try { receiver.stop() } catch { /* Best-effort cleanup. */ } }
    if (opened) { opened = false; try { browser.close() } catch { /* Best-effort cleanup. */ } }
  }
  try {
    if (signal.aborted) throw failure
    if ((await wait(credentials.authState())).kind === 'signedIn') throw signInFailed()
    // Validate the host before binding a listener or opening a browser.
    const authorize = hostUrl(config, '/auth/native/authorize')
    const verifier = new Secret(base64url(random.bytes(32)))
    const challenge = base64url(await wait(random.sha256(Uint8Array.from(verifier.reveal(), char => char.charCodeAt(0)))))
    const state = new Secret(base64url(random.bytes(16)))
    started = true
    starting = receiver.start(PAGE).then(value => {
      // start() may finish after cancellation; it must not leave a listener behind.
      if (controller.signal.aborted) receiver.stop()
      return value
    })
    const port = await wait(starting)
    if (!Number.isInteger(port) || port <= 0 || port > 65535) throw signInFailed()
    const query = new URLSearchParams({
      ...(provider !== undefined && { provider }), code_challenge: challenge, code_challenge_method: 'S256',
      redirect_uri: `http://127.0.0.1:${port}/callback`, state: state.reveal()
    })
    opened = true
    browser.open(`${authorize}?${query.toString()}`)
    let code: Secret | undefined
    while (!code) {
      const target = await wait(receiver.next(Math.max(1, deadline - Date.now())))
      // Only an origin-form /callback target counts. Do not normalize attacker-controlled paths.
      const queryAt = target.indexOf('?')
      if (queryAt === -1 || target.slice(0, queryAt) !== '/callback' || /[\s\\#]/.test(target)) continue
      const params = new URLSearchParams(target.slice(queryAt + 1))
      const states = params.getAll('state')
      if (states.length !== 1 || !sameState(states[0] ?? '', state.reveal())) continue
      if (params.has('error')) throw signInFailed()
      const codes = params.getAll('code')
      if (codes.length !== 1 || !codes[0]) throw signInFailed()
      code = new Secret(codes[0])
    }
    cleanup()
    const session = parseTokenResponse(await wait(sendRequest(transport, config, {
      method: 'POST', path: '/auth/native/token', body: { code: code.reveal(), code_verifier: verifier.reveal() },
      secrets: [code, verifier, state], signal: controller.signal
    })))
    // Wait for credential writes and any rollback before another sign-in can start.
    return await credentials.signIn(session, controller.signal)
  } catch (error) {
    if (controller.signal.aborted) throw failure
    // Do not echo callbacks, consumed codes, PKCE values, adapter errors or exchange responses.
    if (error instanceof HermesError && error.detail.kind === 'cleartextRefused') throw error
    throw signInFailed()
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    cleanup()
    if (starting) {
      const released = starting.finally(() => ACTIVE_RECEIVERS.delete(receiver)).catch(() => {})
      if (cancelled()) await released
    } else ACTIVE_RECEIVERS.delete(receiver)
  }
}

