// Design 0001 §3.6 and design 0002 §7.2: the mobile HTTP transport. Every request to a host goes
// through @xolo/hermes-client; this file only carries the request the client built.

import type { HttpRequest, HttpResponse, HttpTransport } from '@xolo/hermes-client/host'

/** The subset of fetch this adapter needs, so a test fake and expo/fetch both fit. */
export interface FetchResponseLike {
  readonly status: number
  readonly headers: { forEach(callback: (value: string, name: string) => void): void }
  text(): Promise<string>
}

export interface HttpFetchInit {
  method: string
  headers: Record<string, string>
  body?: string
  signal: AbortSignal
  redirect: 'manual'
}

export type FetchLike = (url: string, init: HttpFetchInit) => Promise<FetchResponseLike>

export function createHttpTransport(send: FetchLike): HttpTransport {
  return {
    async send(req: HttpRequest): Promise<HttpResponse> {
      const response = await send(req.url, {
        method: req.method,
        headers: req.headers,
        ...(req.body !== undefined && { body: req.body }),
        signal: req.signal,
        // §3.6: a redirect is an answer, not something to follow to another origin.
        redirect: 'manual'
      })
      const headers: Record<string, string> = {}
      response.headers.forEach((value, name) => {
        headers[name] = value
      })
      return { status: response.status, headers, body: await response.text() }
    }
  }
}
