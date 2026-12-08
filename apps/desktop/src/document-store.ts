import path from 'node:path'
import { createDocumentStore, DataError, type DocumentStorage, type DocumentStore } from '@xolo/data'
import { JsonFile, SerialQueue, type FileOperations } from './json-file'

/** Construct once in main with app.getPath('userData'); never expose this store to the renderer. */
export function createDesktopDocumentStore(userData: string, files?: FileOperations): DocumentStore {
  const file = new JsonFile(path.join(userData, 'data.json'), files)
  const queue = new SerialQueue()
  const storage: DocumentStorage = {
    get: key => queue.run(async () => {
      try {
        return (await file.read()).get(key) ?? null
      } catch (error) {
        // decodeDocument('') reports unreadable, including keys a broken container cannot enumerate.
        if (error instanceof DataError && error.kind === 'unreadable') return ''
        throw error
      }
    }),
    set: (key, value) => queue.run(async () => {
      const values = await file.read()
      values.set(key, value)
      await file.write(values)
    }),
    delete: key => queue.run(async () => {
      const values = await file.read()
      if (values.delete(key)) await file.write(values)
    }),
    keys: prefix => queue.run(async () => [...(await file.read()).keys()].filter(key => key.startsWith(prefix)).sort()),
    // Only confirmed Reset Xolo may replace the entire container without reading it.
    reset: () => queue.run(() => file.write(new Map()))
  }
  return createDocumentStore(storage)
}
