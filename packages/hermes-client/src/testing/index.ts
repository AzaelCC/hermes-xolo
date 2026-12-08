// @xolo/hermes-client/testing: fakes for the adapters, for this package's tests and for the
// packages and apps built on it. Never imported by production code.

export { FakeGateway, FakeHostApi, FakeSocket, type Frame, NO_ANSWER, RpcFailure } from './fake-gateway'
export { FakeTransport, jsonResponse, type ScriptedAnswer } from './fake-transport'
export { MemorySecretStore } from './memory-secret-store'
