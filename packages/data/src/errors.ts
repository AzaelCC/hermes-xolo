export type DataErrorKind =
  | 'unreadable'
  | 'newer'
  | 'invalidDocument'
  | 'invalidSecretKey'
  | 'unreadableIndex'
  | 'storage'
  | 'invalidUrl'
  | 'cleartextRefused'
  | 'invalidHeader'
  | 'tooManyHosts'
  | 'tooManyHeaders'
  | 'unknownHost'
  | 'missingSecret'
  | 'tooLarge'
  | 'ipc'

const messages: Record<DataErrorKind, string> = {
  unreadable: 'Xolo data could not be read. Reset Xolo to continue.',
  newer: 'Xolo data comes from a newer version. Update or reset Xolo to continue.',
  invalidDocument: 'Invalid Xolo document.',
  invalidSecretKey: 'Invalid host secret key.',
  unreadableIndex: 'The secret key index could not be read.',
  storage: 'Secret storage is unavailable.',
  invalidUrl: 'Enter the host as an http or https address without a user name, query or fragment.',
  cleartextRefused: 'Plain HTTP is allowed only for a local, LAN or Tailscale host you opt in for.',
  invalidHeader: 'Each custom header needs a valid, unique name that Xolo does not set itself, and a ' +
    'value on one line.',
  tooManyHosts: 'Xolo holds at most 32 hosts.',
  tooManyHeaders: 'A host has at most 8 custom headers.',
  unknownHost: 'That host is no longer in Xolo.',
  missingSecret: 'A custom header value of this host is missing. Edit the host and enter it again.',
  tooLarge: 'This draft is too long to keep on the device.',
  ipc: "Xolo's window could not reach its background process. Restart Xolo."
}

export function isDataErrorKind(value: unknown): value is DataErrorKind {
  return typeof value === 'string' && Object.hasOwn(messages, value)
}

/** Fixed messages never include a document, secret value or adapter error. */
export class DataError extends Error {
  constructor(readonly kind: DataErrorKind) { super(messages[kind]) }
}
