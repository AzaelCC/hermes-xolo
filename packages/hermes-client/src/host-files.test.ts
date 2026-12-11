// Design 0005 §8.1 and §13.5: the three endpoints, the image-to-file fallback, relative paths and
// every reason a host answer maps to, plus the cache's limit and order.

// eslint-disable-next-line no-restricted-imports -- the test scans Node's diagnostic output for secrets
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import type { HostApi, HostConfig } from './host'
import { HermesError, HostSession, Secret } from './host'
import { createHostFiles, resolveHostPath, type HostFileResult } from './host-files'
import { TEST_TOKEN } from './test-token'
import { FakeTransport, MemorySecretStore, jsonResponse, type ScriptedAnswer } from './testing'

const HEADER = 'host-files-header-only-in-main'
const CONFIG: HostConfig = {
  id: 'host-1',
  baseUrl: 'https://host.example/team/hermes',
  allowCleartext: false,
  customHeaders: [{ name: 'CF-Access-Client-Secret', value: new Secret(HEADER) }]
}

/** `hello`, padded as the host writes it. */
const HELLO = 'aGVsbG8='
const HELLO_URL = `data:text/plain;base64,${HELLO}`

function signedIn(transport: FakeTransport): HostApi {
  const store = new MemorySecretStore()
  store.values.set(`hermes.auth.${CONFIG.id}`, JSON.stringify({
    method: 'sessionToken', accessToken: TEST_TOKEN, userId: 'user-1', provider: 'password'
  }))
  return new HostSession(CONFIG, { transport, secretStore: store })
}

function expectNoSecrets(value: unknown) {
  const printed = JSON.stringify(value) + inspect(value, { depth: 10, showHidden: true })
  for (const secret of [TEST_TOKEN, HEADER]) expect(printed).not.toContain(secret)
}

describe('HostFiles endpoints', () => {
  it('reads an image from /api/media with its path encoded and derives its name, type and size', async () => {
    const transport = new FakeTransport(jsonResponse(200, { data_url: `data:image/png;base64,${HELLO}` }))
    const files = createHostFiles(signedIn(transport))
    const path = '/home/me/a plot & chart?#é.png'
    expect(await files.image(path)).toEqual({
      ok: true, dataUrl: `data:image/png;base64,${HELLO}`, name: 'a plot & chart?#é.png',
      mimeType: 'image/png', size: 5
    })
    expect(transport.requests).toHaveLength(1)
    expect(transport.requests[0]).toMatchObject({
      method: 'GET',
      url: `https://host.example/team/hermes/api/media?path=${encodeURIComponent(path)}`,
      headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'CF-Access-Client-Secret': HEADER }
    })
  })

  it('reads any file from /api/files/read with the host’s own name and type', async () => {
    const transport = new FakeTransport(jsonResponse(200, {
      name: 'report.pdf', path: '/work/report.pdf', size: 5, mime_type: 'application/pdf',
      data_url: 'data:application/pdf;base64,aGVsbG8=', echo: TEST_TOKEN
    }))
    const files = createHostFiles(signedIn(transport))
    expect(await files.file('/work/report.pdf')).toEqual({
      ok: true, dataUrl: 'data:application/pdf;base64,aGVsbG8=', name: 'report.pdf',
      mimeType: 'application/pdf', size: 5
    })
    expect(transport.requests[0]?.url).toBe(
      `https://host.example/team/hermes/api/files/read?path=${encodeURIComponent('/work/report.pdf')}`
    )
  })

  it('reads a remote image through /api/media/proxy with its URL encoded', async () => {
    const transport = new FakeTransport(jsonResponse(200, { data_url: HELLO_URL }))
    const files = createHostFiles(signedIn(transport))
    const url = 'https://fal.media/files/image.png?token=a&size=2'
    expect(await files.proxiedImage(url)).toEqual({
      ok: true, dataUrl: HELLO_URL, name: 'image.png', mimeType: 'text/plain', size: 5
    })
    expect(transport.requests[0]?.url).toBe(
      `https://host.example/team/hermes/api/media/proxy?url=${encodeURIComponent(url)}`
    )
  })

  it.each([403, 415])('falls back from /api/media to /api/files/read on HTTP %s', async status => {
    const transport = new FakeTransport(
      jsonResponse(status, { detail: 'refused' }),
      jsonResponse(200, { name: 'plot.png', size: 5, mime_type: 'image/png', data_url: `data:image/png;base64,${HELLO}` })
    )
    const files = createHostFiles(signedIn(transport))
    expect(await files.image('/workspace/plot.png')).toMatchObject({ ok: true, name: 'plot.png' })
    expect(transport.requests.map(request => new URL(request.url).pathname)).toEqual([
      '/team/hermes/api/media', '/team/hermes/api/files/read'
    ])
  })

  it.each([404, 413, 500])('does not fall back from /api/media on HTTP %s', async status => {
    const transport = new FakeTransport(jsonResponse(status, {}))
    const files = createHostFiles(signedIn(transport))
    expect(await files.image('/workspace/plot.png')).toEqual({
      ok: false, reason: status === 404 ? 'notFound' : status === 413 ? 'tooLarge' : 'failed'
    })
    expect(transport.requests).toHaveLength(1)
  })

  it('returns the file route’s reason when the fallback fails too', async () => {
    const transport = new FakeTransport(jsonResponse(403, {}), jsonResponse(404, {}))
    const files = createHostFiles(signedIn(transport))
    expect(await files.image('/workspace/missing.png')).toEqual({ ok: false, reason: 'notFound' })
  })
})

describe('HostFiles reasons', () => {
  const reasons: Array<[string, ScriptedAnswer, HostFileResult]> = [
    ['HTTP 404', jsonResponse(404, {}), { ok: false, reason: 'notFound' }],
    ['HTTP 413', jsonResponse(413, {}), { ok: false, reason: 'tooLarge' }],
    ['HTTP 403', jsonResponse(403, {}), { ok: false, reason: 'refused' }],
    ['HTTP 415', jsonResponse(415, {}), { ok: false, reason: 'unsupported' }],
    ['HTTP 401', jsonResponse(401, {}), { ok: false, reason: 'failed' }],
    ['HTTP 429', jsonResponse(429, {}), { ok: false, reason: 'failed' }],
    ['HTTP 500', jsonResponse(500, {}), { ok: false, reason: 'failed' }],
    ['a body that is not JSON', jsonResponse(200, '<p>not json</p>'), { ok: false, reason: 'failed' }],
    ['a body without a data URL', jsonResponse(200, { data_url: 1 }), { ok: false, reason: 'failed' }],
    ['a data URL that is not base64', jsonResponse(200, { data_url: 'data:text/plain,hello' }), { ok: false, reason: 'failed' }],
    ['a transport failure', new Error('connection refused'), { ok: false, reason: 'offline' }]
  ]

  it.each(reasons)('maps %s to its reason', async (_name, answer, expected) => {
    const files = createHostFiles(signedIn(new FakeTransport(answer)))
    expect(await files.file('/work/a.txt')).toEqual(expected)
  })

  it.each([
    ['not connected', { kind: 'notConnected' } as const, 'offline'],
    ['unreachable', { kind: 'unreachable', cause: 'offline' } as const, 'offline'],
    ['session expired', { kind: 'sessionExpired' } as const, 'failed'],
    ['an invalid path', { kind: 'invalidPath' } as const, 'failed'],
    ['a host server error', { kind: 'server', status: 502 } as const, 'failed']
  ])('maps %s to %s', async (_name, detail, reason) => {
    const host: Pick<HostApi, 'request'> = {
      request: async () => { throw new HermesError(detail) }
    }
    expect(await createHostFiles(host).file('/work/a.txt')).toEqual({ ok: false, reason })
  })
})

describe('HostFiles cache', () => {
  it('serves the same path from memory, image and file sharing one entry', async () => {
    const transport = new FakeTransport(jsonResponse(200, { data_url: HELLO_URL }))
    const files = createHostFiles(signedIn(transport))
    const first = await files.image('/work/a.txt')
    expect(await files.file('/work/a.txt')).toEqual(first)
    expect(transport.requests).toHaveLength(1)
  })

  it('evicts the least recently used entry first, and never holds more than its limit', async () => {
    // `hello` is five bytes; three of them do not fit in ten.
    const answer = () => jsonResponse(200, { name: 'a.txt', data_url: HELLO_URL })
    const transport = new FakeTransport(answer(), answer(), answer(), answer(), answer())
    const files = createHostFiles(signedIn(transport), { cacheBytes: 10 })
    await files.file('/a.txt')
    await files.file('/b.txt')
    // A lookup of a refreshes it, so b is the oldest when c arrives.
    await files.file('/a.txt')
    await files.file('/c.txt')
    expect(transport.requests.map(request => request.url.split('path=')[1])).toEqual([
      '%2Fa.txt', '%2Fb.txt', '%2Fc.txt'
    ])
    // c is still held; b was evicted.
    await files.file('/c.txt')
    expect(transport.requests).toHaveLength(3)
    await files.file('/b.txt')
    expect(transport.requests).toHaveLength(4)
  })

  it('returns a result larger than the whole cache without holding it', async () => {
    const transport = new FakeTransport(
      jsonResponse(200, { name: 'a.txt', data_url: HELLO_URL }),
      jsonResponse(200, { name: 'a.txt', data_url: HELLO_URL })
    )
    const files = createHostFiles(signedIn(transport), { cacheBytes: 4 })
    expect(await files.file('/a.txt')).toMatchObject({ ok: true, size: 5 })
    expect(await files.file('/a.txt')).toMatchObject({ ok: true, size: 5 })
    expect(transport.requests).toHaveLength(2)
  })
})

describe('resolveHostPath', () => {
  it.each([
    ['an absolute POSIX path', '/home/me/plot.png', '/work/session', '/home/me/plot.png'],
    ['an absolute Windows path', 'C:\\Users\\me\\plot.png', '/work/session', 'C:\\Users\\me\\plot.png'],
    ['an absolute Windows path with a forward slash', 'C:/Users/me/plot.png', '/work', 'C:/Users/me/plot.png'],
    ['a UNC path', '\\\\server\\share\\plot.png', '/work', '\\\\server\\share\\plot.png'],
    ['a home-relative path', '~/plot.png', '/work', '~/plot.png'],
    ['a bare home path', '~', '/work', '~'],
    ['a relative path', 'plot.png', '/work/session', '/work/session/plot.png'],
    ['a relative path with a trailing separator in cwd', 'plot.png', '/work/session/', '/work/session/plot.png'],
    ['a relative path with dot segments', '../plot.png', '/work/session', '/work/session/../plot.png'],
    ['a relative path without a cwd', 'plot.png', undefined, 'plot.png'],
    ['a Windows cwd', 'plot.png', 'C:\\work', 'C:\\work\\plot.png'],
    ['a file URL', 'file:///home/me/a%20b.png', '/work', '/home/me/a b.png'],
    ['a Windows file URL', 'file:///C:/Users/me/a.png', '/work', 'C:\\Users\\me\\a.png'],
    ['a UNC file URL', 'file://server/share/a.png', '/work', '\\\\server\\share\\a.png'],
    ['a file URL with an encoded separator', 'file:///home/me/a%2Fb.png', '/work', 'file:///home/me/a%2Fb.png'],
    ['a file URL with an encoded dot segment', 'file:///home/me/%2e%2e/a.png', '/work', '/home/a.png'],
    ['a file URL that decodes to an encoded dot segment', 'file:///home/me/%252e%252e/a.png', '/work', 'file:///home/me/%252e%252e/a.png'],
    ['a file URL without slashes', 'file:not a url', '/work', '/not a url']
  ])('resolves %s', (_name, path, cwd, expected) => {
    expect(resolveHostPath(path, cwd)).toBe(expected)
  })
})

describe('HostFiles secrets', () => {
  it('returns no token or secret header value in a result or an unmapped failure', async () => {
    const transport = new FakeTransport(
      jsonResponse(200, { data_url: HELLO_URL, name: 'a.txt', mime_type: TEST_TOKEN, echo: HEADER }),
      jsonResponse(500, { detail: `bad ${TEST_TOKEN}` }),
      new Error(`CF-Access-Client-Secret: ${HEADER} rejected`)
    )
    const files = createHostFiles(signedIn(transport))
    const results = [
      await files.file('/work/a.txt'),
      await files.image('/work/b.png'),
      await files.proxiedImage('https://fal.media/image.png')
    ]
    expectNoSecrets(results)
    // The requests did carry the credentials, so the scan means something.
    expect(JSON.stringify(transport.requests.map(request => request.headers))).toContain(TEST_TOKEN)
    expect(JSON.stringify(transport.requests.map(request => request.headers))).toContain(HEADER)
  })
})
