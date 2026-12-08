import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { LoopbackReceiver } from '@xolo/hermes-client/host'

export const MAX_REQUEST_BYTES = 8 * 1024
export const IDLE_TIMEOUT_MS = 10_000

interface WaitingRequest {
  resolve(target: string): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

/** A short-lived listener in main. Callback targets never leave the trusted runtime. */
export class DesktopLoopbackReceiver implements LoopbackReceiver {
  #server: Server | undefined
  readonly #sockets = new Set<Socket>()
  readonly #requests: string[] = []
  readonly #waiting: WaitingRequest[] = []

  async start(page: string): Promise<number> {
    if (this.#server) throw new Error('The sign-in receiver is already running.')
    const rejected = new WeakSet<Duplex>()
    const rawPage = (socket: Duplex, status: number): void => {
      if (socket.destroyed || socket.writableEnded) return
      const message = status === 200 ? 'OK' : status === 413 ? 'Payload Too Large' : 'Bad Request'
      socket.end(`HTTP/1.1 ${status} ${message}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(page)}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n${page}`)
    }
    const receive = (request: IncomingMessage, response: ServerResponse): void => {
      request.on('error', () => undefined)
      const answer = (status: number): void => {
        if (response.writableEnded || this.#server !== server) return
        response.writeHead(status, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(page),
          'Cache-Control': 'no-store',
          'Connection': 'close'
        })
        response.end(page)
      }
      request.on('data', () => {
        if (rejected.has(request.socket)) answer(413)
      })
      request.on('end', () => {
        if (response.writableEnded || this.#server !== server) return
        if (rejected.has(request.socket)) { answer(413); return }
        answer(200)
        if (request.method === 'GET' && request.url) this.deliver(request.url)
      })
      if (rejected.has(request.socket)) answer(413)
      request.resume()
    }
    // Requests without Host also receive the supplied page, rather than Node's default 400.
    const server = createServer({ maxHeaderSize: MAX_REQUEST_BYTES, requireHostHeader: false }, receive)
    this.#server = server
    server.on('connection', socket => {
      if (this.#server !== server) { socket.destroy(); return }
      this.#sockets.add(socket)
      let bytes = 0
      let idle: ReturnType<typeof setTimeout>
      const touch = (): void => {
        clearTimeout(idle)
        idle = setTimeout(() => socket.destroy(), IDLE_TIMEOUT_MS)
      }
      touch()
      // Responses close the connection, so its byte budget covers precisely one request,
      // including the request line, header whitespace and body. Count before Node's HTTP parser.
      socket.prependListener('data', (chunk: Buffer) => {
        touch()
        bytes += chunk.length
        if (bytes > MAX_REQUEST_BYTES) {
          rejected.add(socket)
        }
      })
      socket.on('error', () => undefined)
      socket.on('close', () => {
        clearTimeout(idle)
        this.#sockets.delete(socket)
      })
    })
    server.on('clientError', (_error, socket) => rawPage(socket, rejected.has(socket) ? 413 : 400))
    // Node routes these methods/headers outside its normal request event.
    server.on('connect', (_request, socket) => rawPage(socket, rejected.has(socket) ? 413 : 200))
    server.on('upgrade', (_request, socket) => rawPage(socket, rejected.has(socket) ? 413 : 200))
    server.on('checkContinue', (request, response) => {
      response.writeContinue()
      receive(request, response)
    })
    server.on('checkExpectation', receive)
    return new Promise((resolve, reject) => {
      server.once('close', () => reject(new Error('The sign-in receiver stopped.')))
      server.on('error', () => {
        if (this.#server === server) this.stop()
        reject(new Error('The sign-in receiver could not start.'))
      })
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (this.#server !== server || !address || typeof address === 'string') {
          server.close()
          reject(new Error('The sign-in receiver stopped.'))
          return
        }
        resolve(address.port)
      })
    })
  }

  next(timeoutMs: number): Promise<string> {
    if (!this.#server) return Promise.reject(new Error('The sign-in receiver is not running.'))
    const queued = this.#requests.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    return new Promise((resolve, reject) => {
      const waiting: WaitingRequest = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.#waiting.indexOf(waiting)
          if (index !== -1) this.#waiting.splice(index, 1)
          reject(new Error('The sign-in receiver timed out.'))
        }, timeoutMs)
      }
      this.#waiting.push(waiting)
    })
  }

  stop(): void {
    const server = this.#server
    this.#server = undefined
    server?.close()
    for (const socket of this.#sockets) socket.destroy()
    this.#sockets.clear()
    this.#requests.length = 0
    for (const waiting of this.#waiting.splice(0)) {
      clearTimeout(waiting.timer)
      waiting.reject(new Error('The sign-in receiver stopped.'))
    }
  }

  private deliver(target: string): void {
    const waiting = this.#waiting.shift()
    if (!waiting) {
      this.#requests.push(target)
      return
    }
    clearTimeout(waiting.timer)
    waiting.resolve(target)
  }
}
