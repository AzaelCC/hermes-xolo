# @xolo/hermes-client

Everything between "the user typed a URL" and a live gateway connection to a Hermes Agent host:
[design 0001](../../docs/design/0001-hermes-client.md). Platform-free TypeScript; what a platform
provides comes in through the adapter interfaces of §3.6, implemented in the apps.

| Entry point | Runs in | Holds |
|---|---|---|
| `@xolo/hermes-client/gateway` | The UI runtime (mobile: the app; desktop: the renderer) | `GatewayConnection`, its states and `DialEnd`, `HermesError`, the `HostApi` and `SocketOpener` types, the vendored event and server-request types |
| `@xolo/hermes-client/host` | The trusted runtime (mobile: the app; desktop: Electron main) | `HostSession`, `HostApi`, `Credentials`, auth and ticket types, `Secret`, `HermesError`, the cleartext gate, the adapter interfaces |
| `@xolo/hermes-client/ipc` | Desktop main and renderer | `serveHostApi`, `createHostApiProxy`, plain reply and adapter types, `HermesError` |
| `@xolo/hermes-client/testing` | Tests only | `FakeTransport` (scripted answers), `MemorySecretStore`, `FakeGateway` (a scripted gateway behind a `SocketOpener`), `FakeHostApi` |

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

`HostSession` implements the JSON-only `HostApi`. Its `request(method, path, body?)` applies the
host path rule before loading credentials, authenticates and retries through `Credentials`, and
redacts credential fields and known tokens from results sent to the UI.
All configured custom header values are secrets too: each occurrence of a nonempty value in a
response string or object key becomes `***`. Short or common values such as `1` can therefore
alter unrelated response data. There is no minimum-length exemption for secret values.

`mintTicket()` requests a fresh webapp gateway ticket with the configured profile before each dial.
A webapp 404 switches that host session to `/api/auth/ws-ticket` for its lifetime in the app;
tickets themselves are never cached. Only a pasted session token may fall back to `{kind:'urlToken'}`
when neither endpoint mints for it (401/403/404). Provider-session refusals from either endpoint
do not expire a deployment token; only a webapp 404 is remembered. Network, server and malformed
response failures propagate. `socketPrep()` keeps the base prefix and profile, applies the cleartext
gate, and returns the WebSocket URL and custom headers without managed auth headers. Only after
`urlToken` does the URL contain the current session token. Never log socket URLs.

On desktop, pass `registerSocketHeaders(urlPrefix, headers)` in `HostSessionAdapters`. It runs in
main, keyed by the WebSocket URL without its query (profile and token), and must finish before
`socketPrep()` returns the URL with an empty header map. Registration failures are sanitized.
Mobile sessions continue to return custom headers directly.

`serveHostApi(handle, sessions)` takes a registration callback and a live `ReadonlyMap` of host ids
to `HostApi` implementations. The app's adapter registers the handler on its IPC channel after
validating the sender; the app also owns removing the handler. Calls pass `(hostId, method, args)`;
replies are `{ok:true, value}` or `{ok:false, error: HermesErrorDetail}`. Only HostApi methods are
accepted, with their argument counts and primitive types checked before dispatch. Configure every
desktop session's header registration; the server refuses to send nonempty socket headers.
The preload exposes `invoke(hostId, method, args)`, and the renderer passes it to
`createHostApiProxy(invoke, hostId)` to get a `HostApi` that rebuilds typed `HermesError`s.
The proxy validates reply envelopes and error details; malformed replies become a generic
`malformed` error without quoting the received data.

`GatewayConnection(host, openSocket, { random? })` owns one vendored `JsonRpcGatewayClient` for the
host's lifetime. `start()` dials: a fresh ticket from `host.mintTicket()`, then `host.socketPrep()`,
then `openSocket(url, ['hermes-gateway-v1', 'hermes-gateway-ticket.<ticket>'], headers)`; with
`urlToken` no subprotocol at all, since the host selects none on that path. When a dial ends,
`state` is `waiting` with its `DialEnd` and the delay before the next one (full jitter from 300 ms
to 15 s; 15 s flat when the gateway is `unavailable`). After a refused mint or upgrade, the next
dial checks `host.authState()` first.
`sessionExpired` or a signed-out state moves to `signInRequired`, which stops the loop until
`start()` is called again; `stop()` closes for good. `request()` fails at once with `notConnected`
while the socket is down, never queues, and turns a JSON-RPC error into `rpc` and a missed
deadline (120 s; 300 s for `approval.respond`) into `timeout`.

`setShownSessions(ids)` tells the connection which sessions are on screen. `setWorkingSessions(ids)`
tells it which runtime sessions have a running turn, so the stall probe allows one extra probe while
a turn runs. After every reconnect
(not the first connection), once the vendored replay barriers of those sessions have settled,
`onResync(handler)` receives the ones still shown; the stores call `session.resume` for each.
`wake()` skips a pending retry delay, or probes an open socket with `gateway.ping` (2 s): any
JSON-RPC answer keeps the socket and resyncs the shown sessions, anything else replaces the socket
at once. It does nothing in `idle`, `stopped` or `signInRequired`. The connection does not watch
the auth state: after a sign-out an open socket stays open until its owner calls `stop()` ([archive #97](https://github.com/AzaelCC/xolo-archive/issues/97)).
