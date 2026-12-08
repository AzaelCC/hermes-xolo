import type { DocumentRead } from './documents'

export interface DocumentSchema<T> {
  version: number
  isValid(value: unknown): value is T
  /** Keyed by the source version. Each pure migration returns the next version's document. */
  migrations?: Readonly<Partial<Record<number, (value: unknown) => unknown>>>
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function versionOf(value: unknown): number | undefined {
  if (!isRecord(value) || typeof value.schema !== 'number' ||
      !Number.isSafeInteger(value.schema) || value.schema < 1) return undefined
  return value.schema
}

/** Decode and migrate in memory. Reading never rewrites the stored bytes. */
export function decodeDocument<T>(raw: string, definition: DocumentSchema<T>): DocumentRead<T> {
  try {
    let value: unknown = JSON.parse(raw)
    let version = versionOf(value)
    if (version === undefined) return { kind: 'unreadable' }
    if (version > definition.version) return { kind: 'newer', schema: version }
    while (version < definition.version) {
      const migrate = definition.migrations?.[version]
      if (!migrate) return { kind: 'unreadable' }
      value = migrate(value)
      if (versionOf(value) !== version + 1) return { kind: 'unreadable' }
      version += 1
    }
    return definition.isValid(value) ? { kind: 'ok', value } : { kind: 'unreadable' }
  } catch {
    return { kind: 'unreadable' }
  }
}
