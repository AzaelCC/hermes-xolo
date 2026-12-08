export type DataErrorKind =
  | 'unreadable'
  | 'newer'
  | 'invalidDocument'
  | 'invalidSecretKey'
  | 'unreadableIndex'
  | 'storage'

const messages: Record<DataErrorKind, string> = {
  unreadable: 'Xolo data could not be read. Reset Xolo to continue.',
  newer: 'Xolo data comes from a newer version. Update or reset Xolo to continue.',
  invalidDocument: 'Invalid Xolo document.',
  invalidSecretKey: 'Invalid host secret key.',
  unreadableIndex: 'The secret key index could not be read.',
  storage: 'Secret storage is unavailable.'
}

/** Fixed messages never include a document, secret value or adapter error. */
export class DataError extends Error {
  constructor(readonly kind: DataErrorKind) { super(messages[kind]) }
}
