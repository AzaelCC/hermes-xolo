import type { ClientRequestConstructorOptions, IncomingMessage } from 'electron'
import { HermesError, type HttpResponse, type HttpTransport } from '@xolo/hermes-client/host'

export interface DesktopRequest {
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'abort', listener: () => void): unknown
  on(event: 'redirect', listener: (status: number, method: string, url: string, headers: Record<string, string[]>) => void): unknown
  on(event: 'response', listener: (response: IncomingMessage) => void): unknown
  setHeader(name: string, value: string): void
  end(body?: string): unknown
  abort(): void
}
export type OpenDesktopRequest = (options: ClientRequestConstructorOptions) => DesktopRequest

function headersOf(headers: Record<string, string | string[]>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : value]))
}

/** Electron's net.fetch rejects manual redirects; net.request exposes their status and headers. */
export function createDesktopHttpTransport(openRequest: OpenDesktopRequest): HttpTransport {
  return {
    send(input) {
      return new Promise<HttpResponse>((resolve, reject) => {
        let request: DesktopRequest | undefined
        let settled = false
        const complete = (response?: HttpResponse): void => {
          if (settled) return
          settled = true
          input.signal.removeEventListener('abort', cancel)
          if (response) resolve(response)
          // Electron errors can contain the URL or headers; none of their text leaves main.
          else reject(new HermesError({ kind: 'unreachable', cause: 'The HTTP request failed or was cancelled.' }))
        }
        const abort = (): void => {
          try { request?.abort() } catch { /* The transaction is already settled. */ }
        }
        const cancel = (): void => { complete(); abort() }
        if (input.signal.aborted) { complete(); return }
        try {
          request = openRequest({ method: input.method, url: input.url, redirect: 'manual', credentials: 'omit' })
          request.on('error', () => complete())
          // ClientRequest's Writable close can precede the network response; abort is terminal.
          request.on('abort', () => complete())
          request.on('redirect', (status, _method, _url, headers) => {
            if (settled) return
            // Never call followRedirect: host credentials must stay on their original host.
            complete({ status, headers: headersOf(headers), body: '' })
            abort()
          })
          request.on('response', response => {
            const chunks: Buffer[] = []
            response.on('data', (chunk: Buffer) => { if (!settled) chunks.push(chunk) })
            response.on('error', () => complete())
            response.on('aborted', () => complete())
            response.on('end', () => complete({
              status: response.statusCode,
              headers: headersOf(response.headers),
              body: Buffer.concat(chunks).toString('utf8')
            }))
          })
          input.signal.addEventListener('abort', cancel, { once: true })
          if (input.signal.aborted) { cancel(); return }
          for (const [name, value] of Object.entries(input.headers)) request.setHeader(name, value)
          request.end(input.body)
        } catch {
          complete()
          abort()
        }
      })
    }
  }
}
