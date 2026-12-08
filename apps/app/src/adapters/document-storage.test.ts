import { describe, expect, it } from 'vitest'

import { createDocumentStorage, type KeyValueStorage } from './document-storage'

function memoryStorage() {
  const values = new Map<string, string>()
  const storage: KeyValueStorage = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value)
    },
    removeItem: async key => {
      values.delete(key)
    },
    getAllKeys: async () => [...values.keys()]
  }
  return { storage, values }
}

describe('createDocumentStorage', () => {
  it('maps document keys to the platform key-value store', async () => {
    const { storage, values } = memoryStorage()
    const documents = createDocumentStorage(storage)

    await documents.set('hosts', '{}')
    await documents.set('sessions.one', '{}')
    await documents.set('install', '{}')

    expect(await documents.get('hosts')).toBe('{}')
    expect(await documents.keys('sessions.')).toEqual(['sessions.one'])
    expect(await documents.keys('')).toEqual(['hosts', 'sessions.one', 'install'])

    await documents.delete('sessions.one')
    expect(await documents.get('sessions.one')).toBeNull()
    expect(values.has('sessions.one')).toBe(false)
  })
})
