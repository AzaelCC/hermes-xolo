import { request } from 'node:http'
import { connect, Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DesktopLoopbackReceiver, IDLE_TIMEOUT_MS, MAX_REQUEST_BYTES } from './loopback-receiver'

const page = '<html>Sign-in finished ✓</html>'
const receiver = new DesktopLoopbackReceiver()
const sockets = new Set<Socket>()

afterEach(() => {
  receiver.stop()
  for (const socket of sockets) socket.destroy()
  sockets.clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function send(port: number, method = 'GET', target = '/callback?code=test', body?: string) {
  return new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
    const outgoing = request({
      host: '127.0.0.1', port, method, path: target, agent: false,
      headers: body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }
    }, response => {
      response.setEncoding('utf8')
      let text = ''
      response.on('data', (chunk: string) => { text += chunk })
      response.on('end', () => resolve({ status: response.statusCode, body: text }))
      response.on('error', reject)
    })
    outgoing.on('error', reject)
    outgoing.end(body)
  })
}

function rawRequest(port: number, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(payload))
    sockets.add(socket)
    let text = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => { text += chunk })
    socket.on('error', reject)
    socket.on('close', () => resolve(text))
  })
}

describe('desktop loopback receiver', () => {
  it('binds IPv4 loopback on a free port, answers stray requests and keeps accepting', async () => {
    const listen = vi.spyOn(Server.prototype, 'listen')
    const port = await receiver.start(page)
    expect(listen).toHaveBeenCalledWith(0, '127.0.0.1', expect.any(Function))
    expect(port).toBeGreaterThan(0)
    expect(await send(port, 'GET', '/favicon.ico')).toEqual({ status: 200, body: page })
    expect(await receiver.next(1000)).toBe('/favicon.ico')
    const callback = receiver.next(1000)
    expect(await send(port)).toEqual({ status: 200, body: page })
    expect(await callback).toBe('/callback?code=test')
  })

  it('answers non-GET requests without resolving next, then accepts the browser redirect', async () => {
    const port = await receiver.start(page)
    const delivered = vi.fn()
    const next = receiver.next(1000).then(target => { delivered(target); return target })
    for (const method of ['POST', 'PUT', 'OPTIONS', 'DELETE']) {
      expect(await send(port, method, '/callback?code=ignored', 'ignored')).toEqual({ status: 200, body: page })
      expect(delivered).not.toHaveBeenCalled()
    }
    expect(await send(port, 'HEAD')).toEqual({ status: 200, body: '' })
    expect(delivered).not.toHaveBeenCalled()
    await send(port, 'GET', '/callback?code=real')
    expect(await next).toBe('/callback?code=real')
  })

  it.each([
    'CONNECT example.test:443 HTTP/1.1\r\nHost: example.test\r\n\r\n',
    'GET / HTTP/1.1\r\nHost: loopback\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
    'POST / HTTP/1.1\r\nHost: loopback\r\nExpect: unusual\r\nContent-Length: 0\r\n\r\n',
    'POST / HTTP/1.1\r\nHost: loopback\r\nExpect: 100-continue\r\nContent-Length: 0\r\n\r\n'
  ])('answers special HTTP requests with the page: %s', async payload => {
    const port = await receiver.start(page)
    expect(await rawRequest(port, payload)).toContain(page)
    expect(await send(port)).toEqual({ status: 200, body: page })
    expect(await receiver.next(1000)).toBe('/callback?code=test')
  })

  it.each([
    `GET /${'a'.repeat(MAX_REQUEST_BYTES)} HTTP/1.1\r\nHost: localhost\r\n\r\n`,
    `GET / HTTP/1.1\r\nHost: localhost\r\nX-Long: ${'a'.repeat(MAX_REQUEST_BYTES)}\r\n\r\n`,
    `GET /callback?code=oversized HTTP/1.1\r\nHost: localhost\r\nContent-Length: ${MAX_REQUEST_BYTES}\r\n\r\n${'a'.repeat(MAX_REQUEST_BYTES)}`,
    `GET / HTTP/1.1\r\nX-Padded:${' '.repeat(MAX_REQUEST_BYTES)}x\r\n\r\n`
  ])('caps the entire request at 8 KiB and continues accepting', async payload => {
    const port = await receiver.start(page)
    const delivered = vi.fn()
    const next = receiver.next(1000).then(delivered)
    const answer = await rawRequest(port, payload)
    expect(answer).toContain(page)
    expect(answer).toContain('413')
    expect(delivered).not.toHaveBeenCalled()
    await send(port)
    await next
    expect(delivered).toHaveBeenCalledExactlyOnceWith('/callback?code=test')
  })

  it('accepts a request at exactly the 8 KiB boundary', async () => {
    const port = await receiver.start(page)
    const prefix = 'GET /boundary HTTP/1.1\r\nHost: localhost\r\nX-Pad: '
    const suffix = '\r\n\r\n'
    const payload = prefix + 'x'.repeat(MAX_REQUEST_BYTES - prefix.length - suffix.length) + suffix
    expect(Buffer.byteLength(payload)).toBe(MAX_REQUEST_BYTES)
    expect(await rawRequest(port, payload)).toContain('200 OK')
    expect(await receiver.next(1000)).toBe('/boundary')
  })

  it('counts a body arriving after the headers before delivering a GET', async () => {
    const port = await receiver.start(page)
    const delivered = vi.fn()
    const next = receiver.next(1000).then(delivered)
    const socket = connect(port, '127.0.0.1')
    sockets.add(socket)
    socket.on('error', () => undefined)
    socket.resume()
    await new Promise<void>(resolve => socket.once('connect', resolve))
    const answer = new Promise<string>((resolve, reject) => {
      let text = ''
      socket.setEncoding('utf8')
      socket.on('data', (chunk: string) => { text += chunk })
      socket.on('error', reject)
      socket.on('close', () => resolve(text))
    })
    socket.write(`GET /oversized HTTP/1.1\r\nContent-Length: ${MAX_REQUEST_BYTES}\r\n\r\n`)
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(delivered).not.toHaveBeenCalled()
    socket.write('a'.repeat(MAX_REQUEST_BYTES))
    expect(await answer).toContain(page)
    expect(delivered).not.toHaveBeenCalled()
    await send(port)
    await next
    expect(delivered).toHaveBeenCalledExactlyOnceWith('/callback?code=test')
  })

  it('answers a malformed HTTP request with the page and continues accepting', async () => {
    const port = await receiver.start(page)
    expect(await rawRequest(port, 'INVALID / HTTP/1.1\r\n\r\n')).toContain(page)
    expect(await send(port)).toEqual({ status: 200, body: page })
  })

  it('closes idle sockets after 10 seconds', async () => {
    vi.useFakeTimers()
    const listen = vi.spyOn(Server.prototype, 'listen')
    const port = await receiver.start(page)
    const server = listen.mock.contexts[0]
    if (!(server instanceof Server)) throw new Error('Missing listener')
    const accepted = new Promise<void>(resolve => server.once('connection', () => resolve()))
    const socket = connect(port, '127.0.0.1')
    sockets.add(socket)
    socket.on('error', () => undefined)
    socket.resume()
    await new Promise<void>(resolve => socket.once('connect', resolve))
    await accepted
    const closed = vi.fn()
    const closure = new Promise<void>(resolve => socket.once('close', () => { closed(); resolve() }))
    await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS - 1)
    expect(closed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await closure
    expect(closed).toHaveBeenCalledOnce()
  })

  it('times out next without stopping the listener or consuming a later request', async () => {
    vi.useFakeTimers()
    const port = await receiver.start(page)
    const next = expect(receiver.next(500)).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(500)
    await next
    await send(port)
    expect(await receiver.next(500)).toBe('/callback?code=test')
  })

  it('settles start when stopped before the listener is ready', async () => {
    const starting = expect(receiver.start(page)).rejects.toThrow('stopped')
    receiver.stop()
    await starting
    const port = await receiver.start(page)
    expect(await send(port)).toEqual({ status: 200, body: page })
  })

  it('stop rejects pending requests, closes active sockets, discards queued targets and permits restarting', async () => {
    const port = await receiver.start(page)
    const first = expect(receiver.next(1000)).rejects.toThrow('stopped')
    const second = expect(receiver.next(1000)).rejects.toThrow('stopped')
    const socket = connect(port, '127.0.0.1')
    sockets.add(socket)
    socket.on('error', () => undefined)
    socket.resume()
    await new Promise<void>(resolve => socket.once('connect', resolve))
    const closure = new Promise<void>(resolve => socket.once('close', resolve))
    receiver.stop()
    await Promise.all([first, second, closure])
    receiver.stop()
    await expect(receiver.next(1000)).rejects.toThrow('not running')
    const newPort = await receiver.start(page)
    await expect(receiver.start(page)).rejects.toThrow('already running')
    await send(newPort, 'GET', '/stale')
    receiver.stop()
    const finalPort = await receiver.start(page)
    const next = receiver.next(1000)
    await send(finalPort, 'GET', '/fresh')
    expect(await next).toBe('/fresh')
  })
})
