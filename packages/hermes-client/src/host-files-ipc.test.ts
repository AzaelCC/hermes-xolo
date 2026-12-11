// Design 0005 §8.1 over design 0001 §7's bridge: on desktop main answers HostFiles calls for the
// renderer, checking every argument, and only a result crosses back.

// eslint-disable-next-line no-restricted-imports -- the test scans Node's diagnostic output for secrets
import { inspect } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { HermesError } from './errors'
import type { HostFileResult, HostFiles } from './host-files'
import {
  createHostFilesProxy, serveHostFiles,
  type HostFilesHandler, type HostFilesReply
} from './ipc'
import { TEST_TOKEN } from './test-token'

const OK: HostFileResult = {
  ok: true, dataUrl: 'data:image/png;base64,aGVsbG8=', name: 'a.png', mimeType: 'image/png', size: 5
}
const REFUSED: HostFileResult = { ok: false, reason: 'refused' }

function stub(): HostFiles {
  return {
    image: vi.fn(async () => OK),
    file: vi.fn(async () => REFUSED),
    proxiedImage: vi.fn(async () => OK)
  }
}

function wire(files: ReadonlyMap<string, HostFiles>) {
  let handler: HostFilesHandler = async () => { throw new Error('No handler registered') }
  const sent: Array<{ hostId: unknown; method: unknown; args: unknown }> = []
  const received: HostFilesReply[] = []
  serveHostFiles(registered => { handler = registered }, files)
  const invoke = async (hostId: unknown, method: unknown, args: unknown) => {
    const cloned = structuredClone({ hostId, method, args })
    sent.push(cloned)
    const reply = await handler(cloned.hostId, cloned.method, cloned.args)
    expect(reply).not.toBeInstanceOf(Error)
    const result = structuredClone(reply)
    expect(result).toEqual(reply)
    received.push(result)
    return result
  }
  return { invoke, sent, received, proxy: createHostFilesProxy(invoke, 'host-1') }
}

function expectNoSecrets(value: unknown) {
  const printed = JSON.stringify(value) + inspect(value, { depth: 10, showHidden: true })
  expect(printed).not.toContain(TEST_TOKEN)
}

describe('desktop HostFiles IPC', () => {
  it('round-trips every method and its argument through structuredClone', async () => {
    const files = stub()
    const { proxy, sent } = wire(new Map([['host-1', files]]))
    expect(await proxy.image('/work/a.png')).toEqual(OK)
    expect(await proxy.file('/work/b.pdf')).toEqual(REFUSED)
    expect(await proxy.proxiedImage('https://fal.media/a.png')).toEqual(OK)
    expect(files.image).toHaveBeenCalledWith('/work/a.png')
    expect(files.file).toHaveBeenCalledWith('/work/b.pdf')
    expect(files.proxiedImage).toHaveBeenCalledWith('https://fal.media/a.png')
    expect(sent).toEqual([
      { hostId: 'host-1', method: 'image', args: ['/work/a.png'] },
      { hostId: 'host-1', method: 'file', args: ['/work/b.pdf'] },
      { hostId: 'host-1', method: 'proxiedImage', args: ['https://fal.media/a.png'] }
    ])
  })

  it('rejects malformed arguments before the HostFiles sees them', async () => {
    const cases: Array<[unknown, unknown[]]> = [
      ['image', []], ['image', [1]], ['image', [null]], ['image', ['']], ['image', ['a', 'b']],
      ['file', ['a', 'b']], ['proxiedImage', []], ['proxiedImage', [{}]], ['proxiedImage', ['']],
      ['constructor', ['a']], ['__proto__', ['a']], ['toString', ['a']], [null, ['a']], [1, ['a']]
    ]
    for (const [method, args] of cases) {
      const files = stub()
      const { invoke } = wire(new Map([['host-1', files]]))
      expect(await invoke('host-1', method, args)).toEqual({
        ok: false, error: { kind: 'malformed', detail: 'Invalid HostFiles call' }
      })
      for (const fn of Object.values(files)) expect(fn).not.toHaveBeenCalled()
    }
  })

  it('rejects an invalid or unknown host id without echoing it', async () => {
    const { invoke, received } = wire(new Map([['host-1', stub()]]))
    expect(await invoke({ secret: TEST_TOKEN }, 'image', ['a'])).toMatchObject({ ok: false })
    expect(await invoke(TEST_TOKEN, 'image', ['a'])).toEqual({ ok: false, error: { kind: 'notConnected' } })
    expect(await invoke('host-1', 'image', 'not an array')).toMatchObject({ ok: false })
    expectNoSecrets(received)
  })

  it('answers a HostFiles failure as a result, never a rejection', async () => {
    const host = stub()
    vi.mocked(host.image).mockRejectedValue(new HermesError({ kind: 'notConnected' }))
    vi.mocked(host.file).mockRejectedValue(new HermesError({ kind: 'server', status: 500 }))
    const { proxy, received } = wire(new Map([['host-1', host]]))
    expect(await proxy.image('/a')).toEqual({ ok: false, reason: 'offline' })
    expect(await proxy.file('/a')).toEqual({ ok: false, reason: 'failed' })
    expectNoSecrets(received)
  })

  it('answers a reply it cannot read, or a channel failure, as a result', async () => {
    const unreadable = createHostFilesProxy(async () => 'not a reply', 'host-1')
    expect(await unreadable.image('/a')).toEqual({ ok: false, reason: 'failed' })
    const malformed = createHostFilesProxy(
      async () => ({ ok: false, error: { kind: 'malformed', detail: 'Invalid HostFiles call' } }),
      'host-1'
    )
    expect(await malformed.image('/a')).toEqual({ ok: false, reason: 'failed' })
    const offline = createHostFilesProxy(async () => { throw new Error(TEST_TOKEN) }, 'host-1')
    expect(await offline.image('/a')).toEqual({ ok: false, reason: 'offline' })
  })

  it('rebuilds only HostFileData or a known reason from a reply', async () => {
    const host = stub()
    vi.mocked(host.image).mockResolvedValue({ ...OK, extra: TEST_TOKEN } as HostFileResult)
    vi.mocked(host.file).mockResolvedValue({ ok: false, reason: TEST_TOKEN } as unknown as HostFileResult)
    const { proxy } = wire(new Map([['host-1', host]]))
    expect(await proxy.image('/a')).toEqual(OK)
    expect(await proxy.file('/a')).toEqual({ ok: false, reason: 'failed' })
  })

  it.each<[string, unknown]>([
    ['undefined', undefined], ['null', null], ['boolean', false], ['number', 1],
    ['string', TEST_TOKEN], ['array', []], ['empty object', {}],
    ['success without fields', { ok: true }],
    ['success with a nonstring data URL', { ok: true, dataUrl: 1, name: '', mimeType: '', size: 0 }],
    ['success with a URL that is not a data URL', { ok: true, dataUrl: 'javascript:alert(1)', name: '', mimeType: '', size: 0 }],
    ['success with a nonstring name', { ok: true, dataUrl: 'data:,', name: 1, mimeType: '', size: 0 }],
    ['success with a nonstring type', { ok: true, dataUrl: 'data:,', name: '', mimeType: 1, size: 0 }],
    ['success with a nonnumber size', { ok: true, dataUrl: 'data:,', name: '', mimeType: '', size: '0' }],
    ['success with a negative size', { ok: true, dataUrl: 'data:,', name: '', mimeType: '', size: -1 }],
    ['success with an infinite size', { ok: true, dataUrl: 'data:,', name: '', mimeType: '', size: Infinity }],
    ['failure without a reason', { ok: false }],
    ['failure with an unknown reason', { ok: false, reason: TEST_TOKEN }]
  ])('answers a malformed %s reply with failed', async (_name, reply) => {
    const proxy = createHostFilesProxy(async () => structuredClone(reply), 'host-1')
    const result = await proxy.image('/a')
    expect(result).toEqual({ ok: false, reason: 'failed' })
    expectNoSecrets(result)
  })

  it('waits for a host main builds on demand, and answers an unknown one', async () => {
    const files = stub()
    let handler: HostFilesHandler = async () => { throw new Error('No handler registered') }
    serveHostFiles(registered => { handler = registered }, {
      get: async hostId => hostId === 'host-1' ? files : undefined
    })
    expect(await handler('host-1', 'image', ['/a'])).toMatchObject({ ok: true })
    expect(await handler('host-2', 'image', ['/a'])).toEqual({
      ok: false, error: { kind: 'notConnected' }
    })
  })
})
