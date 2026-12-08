import { afterEach, describe, expect, it } from 'vitest'
import { desktopSocketOpener } from './socket-opener'

class FakeSocket {
  readonly args: unknown[]
  constructor(...args: unknown[]) { this.args = args }
}

const realWebSocket = globalThis.WebSocket

afterEach(() => {
  globalThis.WebSocket = realWebSocket
})

describe('desktopSocketOpener', () => {
  it('dials with the URL and protocols only: main adds the headers', () => {
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket
    const socket = desktopSocketOpener('wss://host.example/api/ws', ['hermes-gateway-v1'], { 'X-Never': 'here' })
    expect(socket).toBeInstanceOf(FakeSocket)
    expect((socket as unknown as FakeSocket).args).toEqual(['wss://host.example/api/ws', ['hermes-gateway-v1']])
  })
})
