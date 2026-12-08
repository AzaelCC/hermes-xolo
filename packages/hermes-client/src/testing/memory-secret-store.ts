import type { SecretStore } from '../adapters'

/** A `SecretStore` in memory. `values` is there for tests to inspect. */
export class MemorySecretStore implements SecretStore {
  readonly values = new Map<string, string>()

  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null
  }

  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value)
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key)
  }
}
