// Main-process persistence shared by the document and encrypted-secret stores.
import * as fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { DataError } from '@xolo/data'

export type FileOperations = Pick<typeof fs, 'mkdir' | 'readFile' | 'writeFile' | 'rename' | 'unlink'>
export type AtomicWriteOperations = Pick<FileOperations, 'mkdir' | 'writeFile' | 'rename' | 'unlink'>

export class SerialQueue {
  #tail: Promise<void> = Promise.resolve()

  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(operation)
    this.#tail = result.then(() => undefined, () => undefined)
    return result
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** Writes a file through a private temporary file beside it, then renames it into place. */
export async function writeFileAtomically(
  file: string,
  contents: string,
  files: AtomicWriteOperations = fs
): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await files.mkdir(path.dirname(file), { recursive: true })
    // A private, exclusive temporary file is on the same filesystem as the destination.
    await files.writeFile(temporary, contents, { mode: 0o600, flag: 'wx' })
    await files.rename(temporary, file)
  } catch {
    throw new DataError('storage')
  } finally {
    // Also remove partial writes. A process killed here can leave only a private temporary file.
    await files.unlink(temporary).catch(() => undefined)
  }
}

/** Each owner runs reads and read-modify-writes through its single queue. */
export class JsonFile {
  constructor(readonly file: string, private readonly files: FileOperations = fs) {}

  async read(): Promise<Map<string, string>> {
    let raw: string
    try {
      raw = await this.files.readFile(this.file, 'utf8')
    } catch (error) {
      if (isMissing(error)) return new Map()
      throw new DataError('storage')
    }
    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      throw new DataError('unreadable')
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value) ||
        !Object.values(value).every(item => typeof item === 'string')) {
      throw new DataError('unreadable')
    }
    return new Map(Object.entries(value))
  }

  async write(values: Map<string, string>): Promise<void> {
    await writeFileAtomically(this.file, JSON.stringify(Object.fromEntries(values)), this.files)
  }
}
