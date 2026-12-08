import { EventEmitter } from 'node:events'
import type { ClientRequestConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { createDesktopHttpTransport } from './http-transport'

class FakeRequest extends EventEmitter {
  readonly setHeader = vi.fn<(name: string, value: string) => void>()
  readonly end = vi.fn((_body?: string | Buffer) => this)
  readonly abort = vi.fn(() => { this.emit('abort'); this.emit('close') })
  readonly followRedirect = vi.fn()
}

class FakeResponse extends EventEmitter {
  constructor(readonly statusCode: number, readonly headers: Record<string, string | string[]> = {}) { super() }
}

function setup() {
  const request = new FakeRequest()
  const open = vi.fn((_options: ClientRequestConstructorOptions) => request)
  const transport = createDesktopHttpTransport(open)
  const controller = new AbortController()
  const input = {
    method: 'POST', url: 'https://host.test/prefix/api', headers: { 'X-Access': 'secret-token' }, body: '{}', signal: controller.signal
  }
  return { request, open, transport, controller, input }
}

describe('desktop HTTP transport', () => {
  it('passes the request through Chromium without following redirects or using session credentials', async () => {
    const { request, open, transport, input } = setup()
    const result = transport.send(input)
    expect(open).toHaveBeenCalledExactlyOnceWith({
      method: 'POST', url: input.url, redirect: 'manual', credentials: 'omit'
    })
    expect(request.setHeader).toHaveBeenCalledExactlyOnceWith('X-Access', 'secret-token')
    expect(request.end).toHaveBeenCalledExactlyOnceWith('{}')
    const response = new FakeResponse(201, { 'X-Host': 'value', Vary: ['Origin', 'Accept'] })
    request.emit('response', response)
    // Electron may close the request while buffered response data is still pending.
    request.emit('close')
    const utf8 = Buffer.from('héllo')
    response.emit('data', utf8.subarray(0, 2))
    response.emit('data', utf8.subarray(2))
    response.emit('end')
    request.emit('close')
    expect(await result).toEqual({ status: 201, headers: { 'X-Host': 'value', Vary: 'Origin, Accept' }, body: 'héllo' })
  })

  it.each([301, 302, 303, 307, 308])('returns redirect %s without following or leaking a later cancellation error', async status => {
    const { request, transport, input } = setup()
    const result = transport.send(input)
    request.emit('redirect', status, 'GET', 'https://other.test', { Location: ['https://other.test'] })
    request.emit('error', new Error('Redirect was cancelled: secret-token'))
    expect(await result).toEqual({ status, headers: { Location: 'https://other.test' }, body: '' })
    expect(request.followRedirect).not.toHaveBeenCalled()
    expect(request.abort).toHaveBeenCalledOnce()
  })

  it('returns HTTP errors with their bodies', async () => {
    const { request, transport, input } = setup()
    const result = transport.send(input)
    const response = new FakeResponse(503)
    request.emit('response', response)
    response.emit('data', Buffer.from('try later'))
    response.emit('end')
    expect(await result).toEqual({ status: 503, headers: {}, body: 'try later' })
  })

  it('does not start a request when its signal is already aborted', async () => {
    const { open, transport, controller, input } = setup()
    controller.abort(new Error('secret-token'))
    await expect(transport.send(input)).rejects.toMatchObject({ detail: { kind: 'unreachable' } })
    expect(open).not.toHaveBeenCalled()
  })

  it('cancels the transaction while a response is arriving and releases its signal listener', async () => {
    const { request, transport, controller, input } = setup()
    const remove = vi.spyOn(input.signal, 'removeEventListener')
    const result = expect(transport.send(input)).rejects.toMatchObject({ detail: { kind: 'unreachable' } })
    const response = new FakeResponse(200)
    request.emit('response', response)
    response.emit('data', Buffer.from('partial'))
    controller.abort(new Error('secret-token'))
    response.emit('aborted')
    response.emit('end')
    await result
    expect(request.abort).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledExactlyOnceWith('abort', expect.any(Function))
  })

  it.each(['error', 'abort'])('sanitizes a request %s and releases the signal listener', async event => {
    const { request, transport, input } = setup()
    const remove = vi.spyOn(input.signal, 'removeEventListener')
    const result = transport.send(input)
    request.emit(event, new Error('secret-token'))
    const failure = await result.catch(error => error)
    expect(failure.detail).toEqual({ kind: 'unreachable', cause: 'The HTTP request failed or was cancelled.' })
    expect(String(failure)).not.toContain('secret-token')
    expect(remove).toHaveBeenCalledExactlyOnceWith('abort', expect.any(Function))
  })

  it.each(['error', 'aborted'])('rejects a response %s rather than returning a partial body', async event => {
    const { request, transport, input } = setup()
    const result = expect(transport.send(input)).rejects.toMatchObject({ detail: { kind: 'unreachable' } })
    const response = new FakeResponse(200)
    request.emit('response', response)
    response.emit('data', Buffer.from('partial'))
    response.emit(event, new Error('secret-token'))
    await result
  })

  it('sanitizes synchronous request setup errors', async () => {
    const { input } = setup()
    const transport = createDesktopHttpTransport(() => { throw new Error('secret-token') })
    await expect(transport.send(input)).rejects.toThrow('The HTTP request failed or was cancelled.')
  })
})
