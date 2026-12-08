// One chain per backing store, shared even if the trusted runtime creates multiple wrappers.
const queues = new WeakMap<object, Promise<void>>()

export function serialize<T>(store: object, operation: () => Promise<T>): Promise<T> {
  const result = (queues.get(store) ?? Promise.resolve()).then(operation)
  // A failed write reaches its caller but does not poison later writes.
  queues.set(store, result.then(() => undefined, () => undefined))
  return result
}
