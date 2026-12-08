import {
  createDocumentStore,
  type DocumentRead,
  type DocumentSchemas,
  type DocumentStore
} from '../documents'

/** Raw JSON is exposed so tests can seed corrupt or future documents and inspect exact bytes. */
export class MemoryDocumentStore implements DocumentStore {
  readonly values = new Map<string, string>()
  readonly #documents: DocumentStore

  constructor(schemas?: DocumentSchemas) {
    this.#documents = createDocumentStore({
      get: async key => this.values.get(key) ?? null,
      set: async (key, value) => { this.values.set(key, value) },
      delete: async key => { this.values.delete(key) },
      keys: async prefix => [...this.values.keys()].filter(key => key.startsWith(prefix)).sort()
    }, schemas)
  }

  get<T>(key: string): Promise<DocumentRead<T>> { return this.#documents.get<T>(key) }
  set<T>(key: string, value: T): Promise<void> { return this.#documents.set(key, value) }
  delete(key: string): Promise<void> { return this.#documents.delete(key) }
  keys(prefix: string): Promise<string[]> { return this.#documents.keys(prefix) }
  reset(): Promise<void> { return this.#documents.reset() }
}
