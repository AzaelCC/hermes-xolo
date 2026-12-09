// Design 0002 §7.2: the mobile column of the platform adapters. The loopback receiver is our own
// Expo module, apps/app/modules/loopback-receiver (archive #44).

import Storage from 'expo-sqlite/kv-store'

import { createDocumentStorage } from './document-storage'
import { createHttpTransport } from './http-transport'
import { mobileFetch } from './mobile-fetch'

export { mobileBrowserLauncher } from './browser-launcher'
export { createDocumentStorage, type KeyValueStorage } from './document-storage'
export { createHttpTransport, type FetchLike, type FetchResponseLike, type HttpFetchInit } from './http-transport'
export { mobileFetch } from './mobile-fetch'
export { mobileRandom } from './random'
export { mobileSecretStore } from './secret-store'
export { openSocket } from './socket-opener'

export const mobileHttpTransport = createHttpTransport(mobileFetch)
export const mobileDocumentStorage = createDocumentStorage(Storage)
