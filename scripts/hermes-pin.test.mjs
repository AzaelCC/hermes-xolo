import { describe, expect, it } from 'vitest'
import { download, importProblems, importSpecifiers, pinnedCommit, properties } from './hermes-pin.mjs'

const set = { 'a.ts': [], 'b.ts': [], 'a.test.ts': ['vitest'] }

describe('importSpecifiers', () => {
  it('finds imports, re-exports, side-effect and dynamic imports, across lines', () => {
    const source = [
      "import type { X } from './a.js'",
      'import {',
      '  Y,',
      '  Z',
      "} from './b'",
      "export * from './c.js'",
      "export { W as V } from './d.js'",
      "import './e.js'",
      "const m = await import('./f.js')",
      "const s = 'from \"nowhere\"'",
      "const methods = { 'session.foreign.import': 1, 'x': \"import './g.js'\" }"
    ].join('\n')
    expect(importSpecifiers(source).sort()).toEqual(['./a.js', './b', './c.js', './d.js', './e.js', './f.js'])
  })
})

describe('importProblems', () => {
  it('accepts imports inside the set, with or without .js', () => {
    expect(importProblems('a.ts', "import { B } from './b.js'\nexport * from './b'", set)).toEqual([])
  })

  it('rejects a relative import outside the set', () => {
    expect(importProblems('a.ts', "import { C } from './c.js'", set)).toEqual(['a.ts imports ./c.js, outside the vendored set'])
  })

  it('rejects a path into another folder, even when the name is in the set', () => {
    expect(importProblems('a.ts', "import { B } from './node/b.js'", set)).toHaveLength(1)
    expect(importProblems('a.ts', "import { B } from '../b.js'", set)).toHaveLength(1)
  })

  it('allows only the packages listed for the file', () => {
    expect(importProblems('a.test.ts', "import { it } from 'vitest'", set)).toEqual([])
    expect(importProblems('a.ts', "import { it } from 'vitest'", set)).toEqual(['a.ts imports the package vitest, which it may not'])
    expect(importProblems('a.ts', "import fs from 'node:fs'", set)).toHaveLength(1)
  })
})

describe('contract.properties', () => {
  it('round-trips the commit', () => {
    const commit = '7e39facb66f32a81d68f943ab3c033ee5f9909de'
    expect(pinnedCommit(properties(commit, '2026-12-05T22:37:54-08:00'))).toBe(commit)
  })

  it('refuses a file without a full commit hash', () => {
    expect(() => pinnedCommit('commit=7e39facb\n')).toThrow()
  })
})

describe('download', () => {
  const url = 'https://raw.githubusercontent.com/NousResearch/hermes-agent/abc/apps/shared/src/a.ts'
  const answer = (status, headers = {}) => new Response(status === 200 ? 'body' : '', { status, headers })

  function fakeFetch(...answers) {
    const calls = []
    const fetchImpl = async (requested, init) => {
      calls.push({ url: requested, headers: init.headers })
      const next = answers.shift()
      if (next instanceof Error) throw next
      return next
    }
    return { calls, fetchImpl }
  }

  function options(fetchImpl, extra = {}) {
    const waits = []
    return { waits, opts: { token: '', fetchImpl, sleep: async ms => { waits.push(ms) }, baseDelayMs: 2000, maxDelayMs: 30000, ...extra } }
  }

  it('retries a rate limit with backoff and returns the body', async () => {
    const { calls, fetchImpl } = fakeFetch(answer(429), answer(503), answer(200))
    const { waits, opts } = options(fetchImpl)
    expect((await download(url, opts)).toString()).toBe('body')
    expect(calls).toHaveLength(3)
    expect(waits).toEqual([2000, 4000])
  })

  it('honours Retry-After in seconds, up to the cap', async () => {
    const { fetchImpl } = fakeFetch(answer(429, { 'retry-after': '7' }), answer(429, { 'retry-after': '600' }), answer(200))
    const { waits, opts } = options(fetchImpl)
    await download(url, opts)
    expect(waits).toEqual([7000, 30000])
  })

  it('retries a network error', async () => {
    const { fetchImpl } = fakeFetch(new TypeError('fetch failed'), answer(200))
    const { waits, opts } = options(fetchImpl)
    expect((await download(url, opts)).toString()).toBe('body')
    expect(waits).toEqual([2000])
  })

  it('retries a connection that drops while the body is read', async () => {
    const dropped = { ok: true, status: 200, arrayBuffer: async () => { throw new TypeError('terminated') } }
    const { fetchImpl } = fakeFetch(dropped, answer(200))
    const { waits, opts } = options(fetchImpl)
    expect((await download(url, opts)).toString()).toBe('body')
    expect(waits).toEqual([2000])
  })

  it('keeps the network error as the cause when it gives up', async () => {
    const reason = new TypeError('fetch failed')
    const { fetchImpl } = fakeFetch(reason, reason)
    const { opts } = options(fetchImpl, { attempts: 2 })
    await expect(download(url, opts)).rejects.toMatchObject({ message: `could not download ${url}: network error`, cause: reason })
  })

  it('gives up after the last attempt', async () => {
    const { calls, fetchImpl } = fakeFetch(answer(503), answer(503), answer(503))
    const { waits, opts } = options(fetchImpl, { attempts: 3 })
    await expect(download(url, opts)).rejects.toThrow(`could not download ${url}: HTTP 503`)
    expect(calls).toHaveLength(3)
    expect(waits).toHaveLength(2)
  })

  it('fails at once on an answer that retrying cannot fix', async () => {
    const { calls, fetchImpl } = fakeFetch(answer(404))
    const { waits, opts } = options(fetchImpl)
    await expect(download(url, opts)).rejects.toThrow('HTTP 404')
    expect(calls).toHaveLength(1)
    expect(waits).toEqual([])
  })

  it('sends the token only to raw.githubusercontent.com, and never in an error', async () => {
    const token = 'ghs_secret-token-value'
    const withToken = fakeFetch(answer(404))
    await expect(download(url, options(withToken.fetchImpl, { token }).opts)).rejects.toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(token) })
    )
    expect(withToken.calls[0].headers).toEqual({ authorization: `Bearer ${token}` })

    const elsewhere = fakeFetch(answer(200))
    await download('https://example.com/a.ts', options(elsewhere.fetchImpl, { token }).opts)
    expect(elsewhere.calls[0].headers).toEqual({})

    const anonymous = fakeFetch(answer(200))
    await download(url, options(anonymous.fetchImpl).opts)
    expect(anonymous.calls[0].headers).toEqual({})
  })
})
