import { afterEach, describe, expect, it } from 'vitest'

import { openSocket } from './socket-opener'

class FakeSocket {
  constructor(
    readonly url: string,
    readonly protocols?: string | string[],
    readonly options?: { headers: Record<string, string> }
  ) {}
}

const realWebSocket = globalThis.WebSocket

afterEach(() => {
  globalThis.WebSocket = realWebSocket
})

describe('openSocket', () => {
  it("passes the host's headers to React Native's WebSocket options", () => {
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket

    const socket = openSocket('wss://host.example/gateway', ['hermes'], { 'X-Access': 'secret' })

    expect(socket).toBeInstanceOf(FakeSocket)
    expect(socket).toMatchObject({
      url: 'wss://host.example/gateway',
      protocols: ['hermes'],
      options: { headers: { 'X-Access': 'secret' } }
    })
  })
})
