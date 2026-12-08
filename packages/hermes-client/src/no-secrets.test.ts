// Design 0001 §8: no secret in an error message, an error detail or a printed configuration. The
// known test token is put everywhere a request carries a secret, and into every failure a host or
// a transport could echo it in; then every way an error or a config can be printed is scanned.

// eslint-disable-next-line no-restricted-imports -- the test checks Node's own inspect output; tests run in Node
import { inspect } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import type { HostConfig } from './config'
import { HermesError } from './errors'
import { HostSession } from './host-session'
import { sendRequest } from './request'
import { Secret } from './secret'
import { FakeTransport, type ScriptedAnswer, jsonResponse } from './testing'
import { TEST_TOKEN } from './test-token'

const CONFIG: HostConfig = {
  id: 'host-1',
  baseUrl: 'https://hermes.example/hermes',
  customHeaders: [
    { name: 'CF-Access-Client-Secret', value: new Secret(TEST_TOKEN) },
    { name: 'X-Hermes-Session-Token', value: new Secret(TEST_TOKEN) }
  ],
  allowCleartext: false
}

const ECHO = { error: TEST_TOKEN, detail: `bad token ${TEST_TOKEN}` }

// What the transport answers or throws; every one of them mentions the token.
const FAILURES: Array<[string, ScriptedAnswer]> = [
  ...[400, 401, 403, 404, 429, 500, 503].map(
    (status): [string, ScriptedAnswer] => [`HTTP ${status} echoing the token`, jsonResponse(status, ECHO, { 'Retry-After': TEST_TOKEN })]
  ),
  ['a 200 that is not JSON', jsonResponse(200, `<p>${TEST_TOKEN}</p>`)],
  ['a transport error quoting the token', new Error(`header CF-Access-Client-Secret: ${TEST_TOKEN} is invalid`)],
  ['a TLS error quoting the token', new Error(`certificate rejected for Bearer ${TEST_TOKEN}`)],
  ['a transport HermesError quoting the token', new HermesError({ kind: 'unreachable', cause: `refused ${TEST_TOKEN}` })],
  ['a thrown string', `Authorization: Bearer ${TEST_TOKEN}` as unknown as Error]
]

/** Everything an error shows when it is logged, reported or sent across IPC. */
function printed(error: HermesError): string[] {
  return [
    error.message,
    String(error),
    error.stack ?? '',
    JSON.stringify(error),
    JSON.stringify(error.detail),
    inspect(error, { depth: 10, showHidden: true })
  ]
}

function expectNoToken(texts: string[]) {
  for (const text of texts) expect(text).not.toContain(TEST_TOKEN)
}

describe('no secret leaks', () => {
  it.each(FAILURES)('from an authenticated request failing with %s', async (_name, answer) => {
    const transport = new FakeTransport(
      typeof answer === 'string' ? () => Promise.reject(answer) : answer
    )
    const error = await sendRequest(transport, CONFIG, {
      method: 'POST',
      path: '/api/x',
      body: { token: 'not the token' },
      bearer: new Secret(TEST_TOKEN)
    }).then(
      () => undefined,
      (e: unknown) => e
    )
    // The request did carry the token, so the scan means something.
    expect(JSON.stringify(transport.requests[0]?.headers)).toContain(TEST_TOKEN)
    expect(error).toBeInstanceOf(HermesError)
    expectNoToken(printed(error as HermesError))
  })

  it.each<[string, ScriptedAnswer]>([
    ...FAILURES,
    ['an HTTP 200 echoing the token without the fields they need', jsonResponse(200, ECHO)]
  ])('from status() and providers() failing with %s', async (_name, answer) => {
    const scripted = typeof answer === 'string' ? () => Promise.reject(answer) : answer
    const host = new HostSession(CONFIG, { transport: new FakeTransport(scripted, scripted) })
    for (const call of [host.status(), host.providers()]) {
      const error = await call.then(
        () => undefined,
        (e: unknown) => e
      )
      expect(error).toBeInstanceOf(HermesError)
      expectNoToken(printed(error as HermesError))
    }
  })

  it('from a request refused before sending', async () => {
    for (const [config, path] of [
      [{ ...CONFIG, baseUrl: 'http://hermes.example' }, '/api/x'],
      [CONFIG, `//${TEST_TOKEN}.example/x`]
    ] as const) {
      const error = await sendRequest(new FakeTransport(), config, { method: 'GET', path, bearer: new Secret(TEST_TOKEN) }).then(
        () => undefined,
        (e: unknown) => e
      )
      expect(error).toBeInstanceOf(HermesError)
      // A path is not a secret, but the refusal does not repeat it either.
      expectNoToken(printed(error as HermesError))
    }
  })

  it('from a timed-out request', async () => {
    vi.useFakeTimers()
    try {
      const transport = new FakeTransport(() => new Promise(() => {}))
      const result = sendRequest(transport, CONFIG, { method: 'GET', path: '/api/x', bearer: new Secret(TEST_TOKEN) }).then(
        () => undefined,
        (e: unknown) => e
      )
      await vi.runAllTimersAsync()
      expectNoToken(printed((await result) as HermesError))
    } finally {
      vi.useRealTimers()
    }
  })

  it('from a printed host configuration or session', () => {
    const host = new HostSession(CONFIG, { transport: new FakeTransport() })
    expectNoToken([
      JSON.stringify(CONFIG),
      inspect(CONFIG, { depth: 10, showHidden: true }),
      JSON.stringify(host),
      inspect(host, { depth: 10, showHidden: true })
    ])
  })
})
