import { describe, expect, it, vi } from 'vitest'

const expoCrypto = vi.hoisted(() => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomBytes: vi.fn((count: number) => new Uint8Array(count).fill(7)),
  digest: vi.fn(
    async (_algorithm: string, data: ArrayBuffer): Promise<ArrayBuffer> =>
      crypto.subtle.digest('SHA-256', data)
  )
}))

vi.mock('expo-crypto', () => expoCrypto)

import { mobileRandom } from './random'

function hex(bytes: Uint8Array): string {
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

describe('mobileRandom', () => {
  it('returns the requested number of bytes from expo-crypto', () => {
    const bytes = mobileRandom.bytes(16)

    expect(expoCrypto.getRandomBytes).toHaveBeenCalledWith(16)
    expect(bytes).toHaveLength(16)
  })

  it('hashes the bytes themselves, including a view into a larger buffer', async () => {
    const backing = new TextEncoder().encode('xxabcxx')
    const view = backing.subarray(2, 5)

    const digest = await mobileRandom.sha256(view)

    // SHA-256 of "abc".
    expect(hex(digest)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const sent = expoCrypto.digest.mock.calls[0]?.[1]
    expect(sent).toBeInstanceOf(ArrayBuffer)
    if (!(sent instanceof ArrayBuffer)) throw new Error('digest did not receive an ArrayBuffer')
    expect(new TextDecoder().decode(new Uint8Array(sent))).toBe('abc')
  })
})
