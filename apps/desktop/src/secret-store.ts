import path from 'node:path'
import type { SafeStorage } from 'electron'
import { DataError } from '@xolo/data'
import type { SecretStore } from '@xolo/hermes-client/host'
import { JsonFile, SerialQueue, type FileOperations } from './json-file'

export type AsyncSafeStorage = Pick<SafeStorage,
  'isAsyncEncryptionAvailable' | 'getSelectedStorageBackend' | 'encryptStringAsync' | 'decryptStringAsync'>

export interface DesktopSecretStore extends SecretStore {
  readonly persists: boolean
}

class MemorySecrets implements DesktopSecretStore {
  readonly persists = false
  readonly #values = new Map<string, string>()

  async get(key: string): Promise<string | null> { return this.#values.get(key) ?? null }
  async set(key: string, value: string): Promise<void> { this.#values.set(key, value) }
  async delete(key: string): Promise<void> { this.#values.delete(key) }
}

class EncryptedSecrets implements DesktopSecretStore {
  readonly persists = true
  readonly #queue = new SerialQueue()

  constructor(private readonly file: JsonFile, private readonly encryption: AsyncSafeStorage) {}

  get(key: string): Promise<string | null> {
    return this.#queue.run(async () => {
      const values = await this.readValues()
      const encoded = values.get(key)
      if (encoded === undefined) return null
      let decoded: Awaited<ReturnType<AsyncSafeStorage['decryptStringAsync']>>
      try {
        const encrypted = Buffer.from(encoded, 'base64')
        if (encrypted.length === 0 || encrypted.toString('base64') !== encoded) throw new Error()
        decoded = await this.encryption.decryptStringAsync(encrypted)
      } catch {
        // A lost key or damaged ciphertext signs this host out; never log the adapter's error.
        values.delete(key)
        await this.file.write(values)
        return null
      }
      if (decoded.shouldReEncrypt) {
        values.set(key, await this.encrypt(decoded.result))
        await this.file.write(values)
      }
      return decoded.result
    })
  }

  set(key: string, value: string): Promise<void> {
    return this.#queue.run(async () => {
      const values = await this.readValues()
      values.set(key, await this.encrypt(value))
      await this.file.write(values)
    })
  }

  delete(key: string): Promise<void> {
    return this.#queue.run(async () => {
      const values = await this.readValues()
      if (values.delete(key)) await this.file.write(values)
    })
  }

  private async readValues(): Promise<Map<string, string>> {
    try {
      return await this.file.read()
    } catch (error) {
      if (!(error instanceof DataError) || error.kind !== 'unreadable') throw error
      // Unparseable secret storage follows the lost-key policy: erase it and sign in again.
      const empty = new Map<string, string>()
      await this.file.write(empty)
      return empty
    }
  }

  private async encrypt(value: string): Promise<string> {
    try {
      return (await this.encryption.encryptStringAsync(value)).toString('base64')
    } catch {
      throw new DataError('storage')
    }
  }
}

/** Call after app.whenReady(): async safeStorage initializes lazily, before selecting the backend. */
export async function createDesktopSecretStore(
  userData: string,
  encryption: AsyncSafeStorage,
  platform: NodeJS.Platform = process.platform,
  files?: FileOperations
): Promise<DesktopSecretStore> {
  try {
    const available = await encryption.isAsyncEncryptionAvailable()
    if (platform === 'linux' && encryption.getSelectedStorageBackend() === 'basic_text') return new MemorySecrets()
    if (!available) throw new DataError('storage')
    return new EncryptedSecrets(new JsonFile(path.join(userData, 'secrets.json'), files), encryption)
  } catch {
    throw new DataError('storage')
  }
}
