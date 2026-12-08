import type { HttpRequest, HttpResponse, HttpTransport } from '../adapters'

/** What the fake answers one request with: a response, a failure to throw, or a function of it. */
export type ScriptedAnswer = HttpResponse | Error | ((req: HttpRequest) => HttpResponse | Promise<HttpResponse>)

/**
 * An `HttpTransport` that answers from a script, in order, and records every request it was sent.
 * A request with no answer left fails, so an unexpected request shows up in the test.
 */
export class FakeTransport implements HttpTransport {
  readonly requests: HttpRequest[] = []
  readonly #script: ScriptedAnswer[]

  constructor(...answers: ScriptedAnswer[]) {
    this.#script = answers
  }

  /** Adds answers to the end of the script. */
  answer(...answers: ScriptedAnswer[]): this {
    this.#script.push(...answers)
    return this
  }

  async send(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push(req)
    const next = this.#script.shift()
    if (next === undefined) throw new Error(`FakeTransport: no answer scripted for ${req.method} ${req.url}`)
    if (next instanceof Error) throw next
    return typeof next === 'function' ? next(req) : next
  }
}

/** A response with `body` serialised as JSON; a string body is sent as is. */
export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  }
}
