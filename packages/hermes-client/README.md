# @xolo/hermes-client

Everything between "the user typed a URL" and a live gateway connection to a Hermes Agent host:
[design 0001](../../docs/design/0001-hermes-client.md). Platform-free TypeScript; what a platform
provides comes in through the adapter interfaces of §3.6, implemented in the apps.

| Entry point | Runs in | Holds |
|---|---|---|
| `@xolo/hermes-client/host` | The trusted runtime (mobile: the app; desktop: Electron main) | `HostSession`, `Credentials`, auth types, `Secret`, `HermesError`, the cleartext gate, the adapter interfaces |
| `@xolo/hermes-client/testing` | Tests only | `FakeTransport` (scripted answers), `MemorySecretStore` |

`/gateway` (the UI runtime) and `/ipc` (desktop) come with their tasks.

The package's code type-checks without Node's types (`tsconfig.json`); its tests run in Node under
Vitest and type-check with them (`tsconfig.test.json`).

Authentication requires `secretStore` on `HostSessionAdapters`. Browser sign-in also requires
`receiver`, `browser` and `random`; public endpoints can be used with only `transport`.
`signInWithBrowser(provider?, signal?)` and `signInWithToken(token)` return only `Identity`.
Sign out before starting another sign-in; attempts while signed in fail without changing credentials.
Candidate credentials become available to authenticated callers only after `/api/auth/me` confirms them.
`authState()` and `onAuthState(handler)` expose state without credentials. `signOut()` clears the
protected session and cancels pending sign-in; gateway owners stop on its auth-state event.

`Credentials` is a trusted-runtime building block for authenticated HTTP calls. Its `request()`
refreshes and retries a 401 once; `bearer()` refreshes on demand within 60 seconds of expiry.
Refreshes share one promise, persist rotated tokens, and cannot restore credentials after sign-out.
There is no background refresh timer. Sessions are stored under `hermes.auth.<hostId>`; broken or
undecryptable records are deleted and read as signed out. A failed load or cleanup is retried on the
next auth operation once storage recovers.
