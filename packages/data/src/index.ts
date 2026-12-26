// @xolo/data: trusted-runtime storage. On desktop these objects stay in Electron main.
export {
  createDocumentStore,
  type DocumentRead,
  type DocumentSchemas,
  type DocumentStorage,
  type DocumentStore
} from './documents'
export { decodeDocument, type DocumentSchema } from './schema'
export { draftKey, type DraftStore } from './drafts'
export { DataError, type DataErrorKind } from './errors'
export { createAppApi, type AppApi, type AppApiOptions } from './app-api'
export {
  editableDisplayName,
  HOSTS_DOCUMENT_KEY,
  normalizeBaseUrl,
  sessionListKey,
  type HostDraft,
  type HostRepository,
  type HostSummary
} from './hosts'
export {
  draftsSchema,
  hostsSchema,
  INSTALL_DOCUMENT_KEY,
  installSchema,
  MAX_DRAFT_BYTES_PER_HOST,
  MAX_DRAFT_BYTES_TOTAL,
  MAX_DRAFT_CHARS,
  MAX_HEADERS,
  MAX_HOSTS,
  schemaForDocument,
  sessionListSchema,
  type DraftEntry,
  type DraftsDocument,
  type HostsDocument,
  type InstallDocument,
  type CachedRow,
  type SessionListDocument,
  type SessionRow,
  type StoredHost
} from './model'
export {
  MAX_OFFLINE_COPY_BYTES,
  MAX_OFFLINE_PER_HOST,
  MAX_OFFLINE_ROWS,
  MAX_OFFLINE_TOTAL_BYTES,
  MemoryOfflineTranscriptBackend,
  OfflineTranscriptStore,
  validateOfflineTranscript,
  type OfflineTranscript,
  type OfflineTranscriptBackend,
  type OfflineTranscriptHosts,
  type OfflineTranscriptStoreOptions,
  type OfflineTranscriptSummary,
  type OfflineTranscriptWrite
} from './offline'
export {
  authSecretKey,
  headerSecretKey,
  IndexedSecretStore,
  type IndexedSecretStoreOptions,
  type InstallRead,
  SECRET_HOST_INDEX
} from './secrets'
