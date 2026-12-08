// Design 0001 §3.6: React Native has no Web Crypto, so random bytes and SHA-256 come from
// expo-crypto. The client uses them for PKCE and state (§4.2).

import type { Random } from '@xolo/hermes-client/host'
import * as Crypto from 'expo-crypto'

export const mobileRandom: Random = {
  bytes: n => Crypto.getRandomBytes(n),
  sha256: async data => {
    // expo-crypto's BufferSource wants an ArrayBuffer-backed view; the adapter's interface accepts
    // any Uint8Array, so copy the bytes first.
    const input = new Uint8Array(data.length)
    input.set(data)
    return new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, input.buffer))
  }
}
