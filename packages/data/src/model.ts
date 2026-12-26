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

/** A session as the list shows it (design 0004 §4.1). */
export interface SessionRow {
  sessionId: string
  /** The host's title, or the start of the first message (R8). */
  title: string
  /** The host has no title: `title` came from the preview, or is the fallback. */
  untitled: boolean
  /** The last reply or first message. */
  preview?: string
  /** Epoch milliseconds. */
  lastActiveAt: number
  messageCount: number
  archived: boolean
}

export type CachedRow = Omit<SessionRow, 'untitled'> & { untitled?: boolean }

/** Design 0004 §4.7: the first rows of each list. `fetchedAt: 0` means nothing was ever fetched. */
export interface SessionListDocument {
  schema: 2
  fetchedAt: number
  sessions: CachedRow[]
  archived: CachedRow[]
}

export interface InstallDocument { schema: 1; installId: string; createdAt: number }

export interface DraftEntry { text: string; updatedAt: number }

export interface DraftsDocument { schema: 1; drafts: Record<string, DraftEntry> }

export const MAX_DRAFT_CHARS = 50_000
export const MAX_DRAFT_BYTES_PER_HOST = 512 * 1024
export const MAX_DRAFT_BYTES_TOTAL = 2 * 1024 * 1024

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

const isCachedRow = (row: unknown): boolean => isRecord(row) && typeof row.sessionId === 'string' &&
  typeof row.title === 'string' && (row.untitled === undefined || typeof row.untitled === 'boolean') &&
  optionalString(row.preview) && timestamp(row.lastActiveAt) && timestamp(row.messageCount) &&
  typeof row.archived === 'boolean'

export const sessionListSchema: DocumentSchema<SessionListDocument> = {
  version: 2,
  isValid: (value): value is SessionListDocument => isRecord(value) && value.schema === 2 &&
    timestamp(value.fetchedAt) && Array.isArray(value.sessions) && value.sessions.every(isCachedRow) &&
    Array.isArray(value.archived) && value.archived.every(isCachedRow),
  // Schema-1 rows lack the message count and the archived flag: reloading a cache is cheaper than
  // inventing them (design 0004 §4.7).
  migrations: { 1: (): SessionListDocument => ({ schema: 2, fetchedAt: 0, sessions: [], archived: [] }) }
}

export const installSchema: DocumentSchema<InstallDocument> = {
  version: 1,
  isValid: (value): value is InstallDocument => isRecord(value) && value.schema === 1 &&
    typeof value.installId === 'string' && value.installId !== '' && timestamp(value.createdAt)
}

const isDraftEntry = (value: unknown): value is DraftEntry =>
  isRecord(value) && typeof value.text === 'string' && timestamp(value.updatedAt)

export const draftsSchema: DocumentSchema<DraftsDocument> = {
  version: 1,
  isValid: (value): value is DraftsDocument => isRecord(value) && value.schema === 1 &&
    isRecord(value.drafts) && Object.values(value.drafts).every(isDraftEntry)
}

export function schemaForDocument(key: string): DocumentSchema<unknown> {
  if (key === 'hosts') return hostsSchema
  if (key === INSTALL_DOCUMENT_KEY) return installSchema
  if (key.startsWith('sessions.') && key.length > 'sessions.'.length) return sessionListSchema
  if (key.startsWith('drafts.') && key.length > 'drafts.'.length) return draftsSchema
  // Unknown keys cannot be interpreted or overwritten by this version of the app.
  return { version: 1, isValid: (_value): _value is never => false }
}
