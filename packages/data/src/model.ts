import type { HostId } from '@xolo/hermes-client/host'
import { isRecord, type DocumentSchema } from './schema'

export const INSTALL_DOCUMENT_KEY = 'install'

export const MAX_HOSTS = 32
export const MAX_HEADERS = 8

export interface HostsDocument { schema: 1; hosts: StoredHost[] }

export interface StoredHost {
  id: HostId
  displayName: string
  baseUrl: string
  allowCleartext: boolean
  profile?: string
  headerNames: string[]
  createdAt: number
  lastUsedAt: number
}

export interface SessionListDocument {
  schema: 1
  fetchedAt: number
  sessions: Array<{ sessionId: string; title?: string; preview?: string; updatedAt: number }>
}

export interface InstallDocument { schema: 1; installId: string; createdAt: number }

const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
const optionalString = (value: unknown): boolean => value === undefined || typeof value === 'string'

function isStoredHost(value: unknown): value is StoredHost {
  return isRecord(value) && typeof value.id === 'string' && typeof value.displayName === 'string' &&
    typeof value.baseUrl === 'string' && typeof value.allowCleartext === 'boolean' &&
    optionalString(value.profile) && Array.isArray(value.headerNames) &&
    value.headerNames.every((name: unknown) => typeof name === 'string') &&
    timestamp(value.createdAt) && timestamp(value.lastUsedAt)
}

export const hostsSchema: DocumentSchema<HostsDocument> = {
  version: 1,
  isValid: (value): value is HostsDocument => isRecord(value) && value.schema === 1 &&
    Array.isArray(value.hosts) && value.hosts.every(isStoredHost)
}

export const sessionListSchema: DocumentSchema<SessionListDocument> = {
  version: 1,
  isValid: (value): value is SessionListDocument => isRecord(value) && value.schema === 1 &&
    timestamp(value.fetchedAt) && Array.isArray(value.sessions) && value.sessions.every((row: unknown) =>
      isRecord(row) && typeof row.sessionId === 'string' && optionalString(row.title) &&
      optionalString(row.preview) && timestamp(row.updatedAt))
}

export const installSchema: DocumentSchema<InstallDocument> = {
  version: 1,
  isValid: (value): value is InstallDocument => isRecord(value) && value.schema === 1 &&
    typeof value.installId === 'string' && value.installId !== '' && timestamp(value.createdAt)
}

export function schemaForDocument(key: string): DocumentSchema<unknown> {
  if (key === 'hosts') return hostsSchema
  if (key === INSTALL_DOCUMENT_KEY) return installSchema
  if (key.startsWith('sessions.') && key.length > 'sessions.'.length) return sessionListSchema
  // Unknown keys cannot be interpreted or overwritten by this version of the app.
  return { version: 1, isValid: (_value): _value is never => false }
}
