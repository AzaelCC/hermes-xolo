import { DataError } from './errors'
import { schemaForDocument } from './model'
import { serialize } from './queue'
import { decodeDocument, versionOf, type DocumentSchema } from './schema'

export type DocumentRead<T> =
  | { kind: 'absent' }
  | { kind: 'ok'; value: T }
  | { kind: 'unreadable' }
  | { kind: 'newer'; schema: number }

/** Absent, broken and future documents must remain distinct in every platform adapter. */
export interface DocumentStore {
  get<T>(key: string): Promise<DocumentRead<T>>
  set<T>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
  keys(prefix: string): Promise<string[]>
  /** Deletes every document; called only by the confirmed Reset Xolo flow. */
  reset(): Promise<void>
}

/** The platform's JSON storage; desktop writes atomically, mobile uses expo-sqlite/kv-store. */
export interface DocumentStorage {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
  keys(prefix: string): Promise<string[]>
  /** Overrides key enumeration when a whole container must be reset without reading it. */
  reset?(): Promise<void>
}

export type DocumentSchemas = (key: string) => DocumentSchema<unknown>

/** Shared schema and overwrite policy for real platform adapters and the in-memory test store. */
export function createDocumentStore(
  storage: DocumentStorage,
  schemas: DocumentSchemas = schemaForDocument
): DocumentStore {
  async function get<T>(key: string): Promise<DocumentRead<T>> {
    const raw = await storage.get(key)
    if (raw === null) return { kind: 'absent' }
    // DocumentStore's generic is the caller's expected type; the key's schema validates the bytes.
    return decodeDocument(raw, schemas(key)) as DocumentRead<T>
  }

  return {
    get,
    set: <T>(key: string, value: T) => serialize(storage, async () => {
      const previous = await get<unknown>(key)
      if (previous.kind === 'unreadable' || previous.kind === 'newer') throw new DataError(previous.kind)
      const definition = schemas(key)
      if (versionOf(value) !== definition.version || !definition.isValid(value)) {
        throw new DataError('invalidDocument')
      }
      await storage.set(key, JSON.stringify(value))
    }),
    // Per-key deletion may remove a broken document, but never an unreadable container.
    delete: (key: string) => serialize(storage, () => storage.delete(key)),
    keys: (prefix: string) => storage.keys(prefix),
    reset: () => serialize(storage, async () => {
      if (storage.reset) { await storage.reset(); return }
      for (const key of await storage.keys('')) await storage.delete(key)
    })
  }
}
