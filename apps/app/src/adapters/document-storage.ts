// Design 0002 §3 and §7.2: the mobile DocumentStore is the key-value store on expo-sqlite, so the
// database Phase 1's transcript cache wants already exists. The document schema and overwrite
// policy stay in @xolo/data; this file only maps keys to the platform store.

import type { DocumentStorage } from '@xolo/data'

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  removeItem(key: string): Promise<void>
  getAllKeys(): Promise<string[]>
}

export function createDocumentStorage(storage: KeyValueStorage): DocumentStorage {
  return {
    get: key => storage.getItem(key),
    set: async (key, value) => {
      await storage.setItem(key, value)
    },
    delete: async key => {
      await storage.removeItem(key)
    },
    keys: async prefix => (await storage.getAllKeys()).filter(key => key.startsWith(prefix))
  }
}
