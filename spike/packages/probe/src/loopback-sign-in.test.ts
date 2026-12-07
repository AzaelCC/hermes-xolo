import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { base64url, parseCallback, signInWithLoopback, type LoopbackReceiver } from './loopback-sign-in'

describe('base64url', () => {
  it('matches Node for every padding length', () => {
    for (let n = 0; n < 40; n++) {
      const bytes = randomBytes(n)
      expect(base64url(bytes)).toBe(bytes.toString('base64url'))
    }
  })
})

describe('parseCallback', () => {
  it('ignores requests that are not the callback', () => {
    expect(parseCallback('/favicon.ico', 's')).toBeUndefined()
  })
  it('rejects a wrong state', () => {
    expect(() => parseCallback('/callback?code=c&state=x', 's')).toThrow('state mismatch')
  })
  it('reports a refusal', () => {
    expect(() => parseCallback('/callback?error=access_denied&state=s', 's')).toThrow('access_denied')
  })
  it('returns the code', () => {
    expect(parseCallback('/callback?code=c1&state=s', 's')).toEqual({ code: 'c1' })
  })
})

describe('signInWithLoopback', () => {
  const setup = (respond: (authorize: URL) => string[]) => {
    const queue: string[] = []
    let stopped = false
    let opened: URL | undefined
    const posts: Array<{ url: string; body: unknown }> = []
    const receiver: LoopbackReceiver = {
      start: async () => 54321,
      next: async () => {
        const t = queue.shift()
        if (t === undefined) throw new Error('loopback receiver timed out')
        return t
      },
      stop: () => {
        stopped = true
      }
    }
    const run = signInWithLoopback('https://hermes.example/', 'basic', {
      receiver,
      randomBytes: n => new Uint8Array(randomBytes(n)),
      sha256: async d => new Uint8Array(createHash('sha256').update(d).digest()),
      openBrowser: url => {
        opened = new URL(url)
        queue.push(...respond(opened))
      },
      closeBrowser: () => {},
      postJson: async (url, body) => {
        posts.push({ url, body })
        return { status: 200, body: JSON.stringify({ access_token: 'tok', provider: 'basic' }) }
      },
      log: () => {}
    })
    return { run, opened: () => opened!, posts, stopped: () => stopped }
  }

  it('runs PKCE end to end and skips stray requests', async () => {
    const t = setup(a => ['/favicon.ico', `/callback?code=abc&state=${a.searchParams.get('state')}`])
    await expect(t.run).resolves.toBe('tok')
    const a = t.opened()
    expect(a.pathname).toBe('/auth/native/authorize')
    expect(a.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:54321/callback')
    expect(a.searchParams.get('code_challenge_method')).toBe('S256')
    const { url, body } = t.posts[0]!
    expect(url).toBe('https://hermes.example/auth/native/token')
    const { code, code_verifier } = body as { code: string; code_verifier: string }
    expect(code).toBe('abc')
    expect(createHash('sha256').update(code_verifier).digest('base64url')).toBe(a.searchParams.get('code_challenge'))
    expect(t.stopped()).toBe(true)
  })

  it('stops the receiver and redeems nothing on a forged state', async () => {
    const t = setup(() => ['/callback?code=abc&state=forged'])
    await expect(t.run).rejects.toThrow('state mismatch')
    expect(t.posts).toHaveLength(0)
    expect(t.stopped()).toBe(true)
  })
})
