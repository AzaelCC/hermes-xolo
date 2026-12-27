// apps/app has no Node type dependency; the offline store test runs under Node 26 and uses these
// built-ins. Declaring only what the test calls avoids pulling Node's globals into the app.
declare module 'node:fs/promises' {
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<void>
  export function mkdtemp(prefix: string): Promise<string>
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
  export function readdir(path: string): Promise<string[]>
}

declare module 'node:os' {
  const os: { tmpdir(): string }
  export default os
}

declare module 'node:path' {
  const path: { join(...parts: string[]): string }
  export default path
}

declare module 'node:sqlite' {
  export type SQLiteOutputValue = string | number | bigint | null | Uint8Array

  export interface StatementSync {
    run(...params: unknown[]): unknown
    get(...params: unknown[]): Record<string, SQLiteOutputValue> | undefined
    all(...params: unknown[]): Array<Record<string, SQLiteOutputValue>>
  }

  export class DatabaseSync {
    constructor(location: string)
    exec(source: string): void
    prepare(source: string): StatementSync
    close(): void
  }
}
