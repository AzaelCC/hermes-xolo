import { FakeTransport, MemorySecretStore } from '@xolo/hermes-client/testing'
import { createAppApi, type AppApiOptions } from '../app-api'
import type { InstallDocument } from '../model'
import { MemoryOfflineTranscriptBackend } from '../offline'
import { IndexedSecretStore } from '../secrets'
import { MemoryDocumentStore } from './memory-document-store'

const install: InstallDocument = { schema: 1, installId: 'test-install', createdAt: 1 }

/** install is absent on a fresh install or a reinstall; the other three are what a read reports. */
export type InstallState = 'absent' | 'ok' | 'unreadable' | 'newer'

let calls = 0

/** Distinct bytes for host ids without real randomness, even across instances. */
export function countingRandom() {
  return {
    // Each call's bytes end in a counter shared by every instance, so no two calls repeat.
    bytes: (n: number) => {
      calls += 1
      return Uint8Array.from({ length: n }, (_, i) => i < n - 4 ? i : (calls >>> (8 * (n - 1 - i))) & 0xff)
    },
    sha256: async () => new Uint8Array(32)
  }
}

/** An AppApi over in-memory stores with an installed `install` document. */
export function createTestAppApi(options: Partial<Pick<AppApiOptions, 'secretsPersist' | 'now' | 'offline'>> & {
  documents?: MemoryDocumentStore
  store?: MemorySecretStore
  transport?: FakeTransport
  /**
   * The install document a fresh store starts with; `ok` unless given. Ignored when `documents`
   * already holds an install document, so a test can seed its own bytes.
   */
  install?: InstallState
} = {}) {
  const documents = options.documents ?? new MemoryDocumentStore()
  if (!documents.values.has('install')) {
    if (options.install === 'unreadable') documents.values.set('install', '{')
    else if (options.install === 'newer') documents.values.set('install', JSON.stringify({ schema: 2 }))
    else if (options.install !== 'absent') documents.values.set('install', JSON.stringify(install))
  }
  const store = options.store ?? new MemorySecretStore()
  const transport = options.transport ?? new FakeTransport()
  const secrets = new IndexedSecretStore({ store, documents, createInstall: () => install })
  const offline = options.offline ?? new MemoryOfflineTranscriptBackend()
  const api = createAppApi({
    documents,
    secrets,
    adapters: { transport, random: countingRandom() },
    secretsPersist: options.secretsPersist ?? true,
    offline,
    now: options.now ?? (() => 1_000)
  })
  return { api, documents, store, transport, secrets, offline }
}
