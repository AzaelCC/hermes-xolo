// Design 0001 §8: how every token, ticket and secret header value travels inside the package.

const MASK = 'Secret(***)'

// Node's `util.inspect` (console.log, the REPL, Vitest's diffs) looks this symbol up. Using the
// registered symbol needs no Node import, so the package stays platform-free.
const INSPECT = Symbol.for('nodejs.util.inspect.custom')

/**
 * A value that must never reach a log, an error message, UI state or a serialised document by
 * accident. Printing, interpolating or serialising it gives `Secret(***)`; only {@link reveal}
 * gives the value, and is called only where an HTTP header, a subprotocol or the store's write
 * needs it.
 */
export class Secret {
  // A private field is not an own property: spreading, `Object.keys`, `structuredClone` and IPC
  // serialisation do not copy it.
  readonly #value: string

  constructor(value: string) {
    this.#value = value
  }

  reveal(): string {
    return this.#value
  }

  toString(): string {
    return MASK
  }

  toJSON(): string {
    return MASK
  }

  [INSPECT](): string {
    return MASK
  }
}
