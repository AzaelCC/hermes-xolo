import { describe, expect, it } from 'vitest'

import { createHttpTransport, type HttpFetchInit } from './http-transport'

describe('createHttpTransport', () => {
  it('returns any answer as is, without following a redirect', async () => {
    const calls: Array<{ url: string; init: HttpFetchInit }> = []
    const transport = createHttpTransport(async (url, init) => {
      calls.push({ url, init })
      return new Response('moved', {
        status: 302,
        headers: { Location: '/elsewhere', 'X-Answer': 'yes' }
      })
    })
    const signal = new AbortController().signal

    const response = await transport.send({
      method: 'GET',
      url: 'https://host.example/api',
      headers: { Accept: 'application/json' },
      signal
    })

    expect(response.status).toBe(302)
    expect(response.body).toBe('moved')
    expect(response.headers).toMatchObject({ location: '/elsewhere', 'x-answer': 'yes' })
    expect(calls).toEqual([
      {
        url: 'https://host.example/api',
        init: {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal,
          redirect: 'manual'
        }
      }
    ])
  })

  it('sends a body only when the request has one', async () => {
    let init: HttpFetchInit | undefined
    const transport = createHttpTransport(async (_url, requestInit) => {
      init = requestInit
      return new Response('{}', { status: 200 })
    })

    await transport.send({
      method: 'POST',
      url: 'https://host.example/api',
      headers: {},
      body: '{"a":1}',
      signal: new AbortController().signal
    })

    expect(init?.body).toBe('{"a":1}')
  })
})
