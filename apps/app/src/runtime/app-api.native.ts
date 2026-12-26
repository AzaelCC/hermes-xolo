import {
  createAppApi, createDocumentStore, IndexedSecretStore, MemoryOfflineTranscriptBackend, type AppApi
} from '@xolo/data'
import { randomUUID } from 'expo-crypto'
import { loopbackReceiver } from '../../modules/loopback-receiver'
import {
  mobileBrowserLauncher,
  mobileDocumentStorage,
  mobileHttpTransport,
  mobileRandom,
  mobileSecretStore
} from '../adapters'

export function createRuntimeApi(): AppApi {
  const documents = createDocumentStore(mobileDocumentStorage)
  return createAppApi({
    documents,
    secrets: new IndexedSecretStore({
      store: mobileSecretStore,
      documents,
      createInstall: () => ({ schema: 1, installId: randomUUID(), createdAt: Date.now() })
    }),
    adapters: {
      transport: mobileHttpTransport,
      receiver: loopbackReceiver,
      browser: mobileBrowserLauncher,
      random: mobileRandom
    },
    secretsPersist: true,
    offline: new MemoryOfflineTranscriptBackend()
  })
}
