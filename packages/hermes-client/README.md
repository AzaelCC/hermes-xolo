# @xolo/hermes-client

Everything between "the user typed a URL" and a live gateway connection to a Hermes Agent host:
[design 0001](../../docs/design/0001-hermes-client.md). Platform-free TypeScript; what a platform
provides comes in through the adapter interfaces of §3.6, implemented in the apps.

| Entry point | Runs in | Holds |
|---|---|---|
| `@xolo/hermes-client/host` | The trusted runtime (mobile: the app; desktop: Electron main) | `HostSession`, `Secret`, `HermesError`, the cleartext gate, the adapter interfaces |
| `@xolo/hermes-client/testing` | Tests only | `FakeTransport` (scripted answers), `MemorySecretStore` |

`/gateway` (the UI runtime) and `/ipc` (desktop) come with their tasks.

The package's code type-checks without Node's types (`tsconfig.json`); its tests run in Node under
Vitest and type-check with them (`tsconfig.test.json`).
