// Design 0004 §9.6 and ADR 0013: mobile keeps offline transcript copies in a SQLite database of
// their own in the platform's cache directory, outside the document store and backups.

import {
  DataError,
  type OfflineTranscriptBackend,
  type OfflineTranscriptSummary,
  type OfflineTranscriptWrite
} from '@xolo/data'
import type { HostId } from '@xolo/hermes-client/host'

export const OFFLINE_TRANSCRIPTS_DATABASE = 'offline-transcripts.db'

export type OfflineDatabaseValue = string | number | null

/** The subset of expo-sqlite's database the backend uses, so tests can pass a stand-in. */
export interface OfflineDatabase {
  execAsync(source: string): Promise<void>
  runAsync(source: string, params: OfflineDatabaseValue[]): Promise<unknown>
  getFirstAsync<T>(source: string, params: OfflineDatabaseValue[]): Promise<T | null>
  getAllAsync<T>(source: string, params: OfflineDatabaseValue[]): Promise<T[]>
}

export type OpenOfflineDatabase = (name: string, directory: string) => Promise<OfflineDatabase>

const CREATE_COPIES = `CREATE TABLE IF NOT EXISTS copies (
  host_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  opened_at REAL NOT NULL,
  saved_at REAL NOT NULL,
  "schema" INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (host_id, session_id)
)`

const keyOf = (hostId: HostId, sessionId: string): string => JSON.stringify([hostId, sessionId])

interface CopySummaryRow {
  host_id: string
  session_id: string
  opened_at: number
  saved_at: number
  bytes: number
}

/**
 * OfflineTranscriptBackend over the mobile cache database. `write` stages the body in memory;
 * `commit` replaces the row with one upsert statement, so a failed write leaves the previous copy.
 */
export class MobileOfflineTranscriptBackend implements OfflineTranscriptBackend {
  readonly #openDatabase: OpenOfflineDatabase
  readonly #directory: string
  readonly #staged = new Map<string, OfflineTranscriptWrite>()
  #database: Promise<OfflineDatabase> | undefined
  #tail: Promise<void> = Promise.resolve()

  constructor(openDatabase: OpenOfflineDatabase, directory: string) {
    this.#openDatabase = openDatabase
    this.#directory = directory
  }

  read(hostId: HostId, sessionId: string): Promise<string | null> {
    return this.#run(async database => {
      const row = await database.getFirstAsync<{ body: string }>(
        'SELECT body FROM copies WHERE host_id = ? AND session_id = ?',
        [hostId, sessionId]
      )
      return row?.body ?? null
    })
  }

  write(copy: OfflineTranscriptWrite): Promise<void> {
    this.#staged.set(keyOf(copy.hostId, copy.sessionId), { ...copy })
    return Promise.resolve()
  }

  commit(hostId: HostId, sessionId: string): Promise<void> {
    const key = keyOf(hostId, sessionId)
    const staged = this.#staged.get(key)
    if (!staged) return Promise.reject(new DataError('storage'))
    return this.#run(async database => {
      await database.runAsync(
        `INSERT INTO copies (host_id, session_id, opened_at, saved_at, "schema", body)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (host_id, session_id) DO UPDATE SET
           opened_at = excluded.opened_at,
           saved_at = excluded.saved_at,
           "schema" = excluded."schema",
           body = excluded.body`,
        [staged.hostId, staged.sessionId, staged.openedAt, staged.savedAt, staged.schema, staged.body]
      )
    }).finally(() => {
      if (this.#staged.get(key) === staged) this.#staged.delete(key)
    })
  }

  delete(hostId: HostId, sessionId: string): Promise<void> {
    this.#staged.delete(keyOf(hostId, sessionId))
    return this.#run(async database => {
      await database.runAsync('DELETE FROM copies WHERE host_id = ? AND session_id = ?', [hostId, sessionId])
    })
  }

  list(): Promise<OfflineTranscriptSummary[]> {
    return this.#run(async database => {
      const rows = await database.getAllAsync<CopySummaryRow>(
        `SELECT host_id, session_id, opened_at, saved_at,
                length(CAST(body AS BLOB)) AS bytes
           FROM copies`,
        []
      )
      return rows.map(row => ({
        hostId: row.host_id,
        sessionId: row.session_id,
        openedAt: row.opened_at,
        savedAt: row.saved_at,
        bytes: row.bytes
      }))
    })
  }

  #run<T>(operation: (database: OfflineDatabase) => Promise<T>): Promise<T> {
    const result = this.#tail.then(async () => {
      try {
        return await operation(await this.#connect())
      } catch (error) {
        throw error instanceof DataError ? error : new DataError('storage')
      }
    })
    this.#tail = result.then(() => undefined, () => undefined)
    return result
  }

  #connect(): Promise<OfflineDatabase> {
    if (this.#database) return this.#database
    const opening = (async () => {
      const database = await this.#openDatabase(OFFLINE_TRANSCRIPTS_DATABASE, this.#directory)
      await database.execAsync(CREATE_COPIES)
      return database
    })()
    this.#database = opening
    // A failed open or schema write can be retried by the next call.
    opening.catch(() => {
      if (this.#database === opening) this.#database = undefined
    })
    return opening
  }
}

export function createMobileOfflineTranscriptBackend(
  openDatabase: OpenOfflineDatabase,
  cacheDirectory: string
): MobileOfflineTranscriptBackend {
  return new MobileOfflineTranscriptBackend(openDatabase, cacheDirectory)
}
