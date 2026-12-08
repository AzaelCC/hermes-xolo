# Design 0001: hermes-client: connect, sign in and stay connected

- **Status:** Accepted
- **Feature issue:** [#9](https://github.com/AzaelCC/xolo-archive/issues/9)
- **PRD:** n/a (infrastructure)
- **Decisions:** [ADR 0002](../adr/0002-depend-on-hermes-only.md),
  [ADR 0004](../adr/0004-native-sign-in-with-loopback-redirect.md),
  [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md),
  [ADR 0006](../adr/0006-vendor-hermes-typescript.md)

Sections are numbered so tasks can point at them. Hermes facts below are from hermes-agent at the
commit pinned in `spec/hermes/contract.properties` (`7e39facb`); file paths are in that repo. Code
sketches show the shape other tasks rely on; names may change in review, but only together with
this document while it is Accepted. This rewrite replaces the Kotlin design (see git history); what
spike #22 learned is in [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md), Spike
results.

## 1. Context and goals

The vendored package (ADR 0006) gives us Hermes' contract types, `JsonRpcRequestChannel` and
`JsonRpcGatewayClient`: requests, server requests, heartbeat, and replay of missed events after a
reconnect. It does no HTTP and never decides when to reconnect. `@xolo/hermes-client` adds
everything between "the user typed a URL" and "a live, typed gateway connection that never loses an
event":

- the HTTP foundation: host configuration, transport security, errors;
- sign-in and keeping it alive;
- minting a ticket and dialling the gateway;
- the reconnect loop, and resyncing sessions after a reconnect;
- the split across Electron's two processes on desktop;
- an opt-in live test suite against a real Hermes.

**Goals.** Correct before fast: no lost or duplicated events, no hanging calls, no secret in a log
or in UI state. Everything except the platform adapters (§3) is plain TypeScript, tested with
Vitest and fake timers.

**Non-goals.** Storing anything other than credentials (hosts and caches are
[design 0002](0002-device-data-and-first-app.md)). UI. Push. Plugin routes. Live voice (it uses the
same `HostApi`, but its design comes with its phase).

## 2. Overview

```
   UI runtime  (mobile: the app's JS; desktop: the renderer)
   ┌──────────────────────────────────────────────────────────────┐
   │ screens / stores: state only, never secrets                  │
   │        │                                                     │
   │  GatewayConnection (§6) ─── wraps ──▶ JsonRpcGatewayClient   │
   │        │   reconnect loop, resync           (vendored)       │
   │        │ mintTicket, request                    │ socket      │
   │        ▼                                        ▼             │
   │  HostApi (§4–§5) ◀──── desktop: IPC proxy (§7) │ SocketOpener │
   └────────┼───────────────────────────────────────┼─────────────┘
            │ mobile: same runtime                   │
   Trusted runtime (mobile: the app's JS; desktop: Electron main)
   ┌────────▼───────────────────────────────────────┼─────────────┐
   │  HostSession: config, cleartext gate, HTTP, Credentials,     │
   │               browser sign-in, ticket minting                │
   │     uses: HttpTransport, SecretStore, LoopbackReceiver,      │
   │           BrowserLauncher, Random                            │
   └──────────────────────────────────────────────────────────────┘
```

| Package | Holds |
|---|---|
| Vendored (ADR 0006) | Hermes' four files from `apps/shared/src`, unchanged: `gateway-contract.generated.ts`, `json-rpc-channel.ts`, `json-rpc-gateway.ts`, `gateway-events.ts` |
| `@xolo/hermes-client` | Everything in this design except the adapters; entry points `/host` (trusted runtime), `/gateway` (UI runtime), `/ipc` (§7) |
| `apps/app`, `apps/desktop` | The platform adapters (§3.6): mobile in the Expo app, desktop in Electron with the IPC wiring |

**The traffic rule.** All traffic to a host goes through `@xolo/hermes-client`. Adapters provide
primitives (send this HTTP request, open this socket) and are called only by it; no screen, store or
other package calls `fetch` or opens a socket to a host. The cleartext gate (§3.2) depends on it.

## 3. Foundation

### 3.1 Host configuration

```ts
export interface HostConfig {
  id: HostId                    // stable local id, assigned by the host store (design 0002)
  baseUrl: string               // https://host[:port][/prefix]; the prefix is kept on every path
  customHeaders: CustomHeader[] // e.g. a Cloudflare Access token
  allowCleartext: boolean
  profile?: string              // Hermes profile to open; absent: the gateway's default
}
export interface CustomHeader { name: string; value: Secret }
```

`Secret` (§8) is how every token, ticket and secret header value travels inside the package.

### 3.2 Transport security

Cleartext `http://` and `ws://` are refused unless **both**: the host opted in (`allowCleartext`),
and its host name is one of:

- an IP literal that is loopback, private LAN (`10/8`, `172.16/12`, `192.168/16`, `fc00::/7`,
  `fe80::/10`) or Tailscale CGNAT (`100.64.0.0/10`);
- `localhost`, a single-label name (`nas`), or a name under `.local`, `.home.arpa` or `.ts.net`.

The check runs on the parsed URL before any request is sent. Unlike the Kotlin design, names are not
resolved first: React Native has no DNS API. The opt-in is what guards against a LAN name that
resolves somewhere public. HTTPS uses the platform's trust store; no pinning in Phase 0.

This is the only cleartext gate. The platforms are configured to allow cleartext and rely on it:
Android's network security config, iOS App Transport Security, nothing on desktop
([design 0002](0002-device-data-and-first-app.md)). The spike found that an Android release build
refuses cleartext unless configured (ADR 0005, Consequences).

### 3.3 Requests

`HostSession` builds every request: the base URL with its prefix, the host's custom headers, and
`Authorization: Bearer <token>` when the call is authenticated (§4.5). It drops user headers Hermes
manages itself: `Authorization`, `Cookie`, `Host`, `Origin`, `X-Hermes-Session-Token`,
`X-Hermes-Gateway-Ticket`, `X-Hermes-Window-Ticket` (case-insensitive).

**Paths stay on the host.** Every path, including those `HostApi.request` receives from the UI
runtime (§5.1), must start with a single `/` and contain no scheme, no authority (`//`), no
backslash, no `..` or `.` segment, and no percent-encoded `/`, `\` or `.`. The URL is the base URL's
origin and prefix followed by that path, and the result is checked to keep both. Anything else is
rejected before a request is built, so the bearer and the custom headers can only go to the host
they belong to.

Timeouts: 15 s to connect plus 30 s for the response, through `AbortSignal`.

### 3.4 Status and providers

| Call | Endpoint | Notes |
|---|---|---|
| `status()` | `GET /api/status` | Reachability and version |
| `providers()` | `GET /api/auth/providers` | Public discovery on gated hosts; the private deployment-token listener requires sign-in first. Signed-in calls use the bearer. `{providers:[{name, display_name, supports_password}]}`; an empty list is valid. 503: no provider registered |

Bodies are parsed as JSON and read defensively: unknown fields are ignored, and a missing or
mistyped field the caller needs is `Malformed`.

### 3.5 Errors

Every failure is a `HermesError`, thrown. The vendored client throws plain `Error`s, and wrapping
them in a result type at every call site would cost more than it gives.

```ts
export class HermesError extends Error {
  constructor(readonly detail: HermesErrorDetail) { super(describe(detail)) }
}
export type HermesErrorDetail =
  | { kind: 'unreachable'; cause: string }           // DNS, connect, timeout, offline
  | { kind: 'tls'; cause: string }
  | { kind: 'cleartextRefused' }
  | { kind: 'signInAborted' }                        // cancelled through HostApi
  | { kind: 'signInFailed' }                         // generic browser callback/exchange failure
  | { kind: 'unauthorized' }                         // 401 other than session_expired
  | { kind: 'sessionExpired' }                       // must sign in again (§4)
  | { kind: 'rateLimited'; retryAfterMs?: number }   // 429
  | { kind: 'server'; status: number }               // 5xx
  | { kind: 'unexpected'; status: number }           // other 4xx
  | { kind: 'malformed'; detail: string }            // body did not parse or lacked a field
  | { kind: 'notConnected' }                         // gateway call while not open (§6)
  | { kind: 'rpc'; code: number; message: string }   // the gateway answered a call with an error
  | { kind: 'timeout' }                              // a gateway call got no answer in time
  | { kind: 'invalidPath' }                          // §3.3
```

`detail` is plain JSON, so it crosses the IPC boundary (§7) as is. No message contains a secret
(§8).

### 3.6 Platform adapters

```ts
export interface HttpTransport {          // mobile: expo/fetch; desktop main: net.request
  send(req: { method: string; url: string; headers: Record<string, string>; body?: string;
              signal: AbortSignal }): Promise<{ status: number; headers: Record<string, string>; body: string }>
}
export interface SecretStore {            // mobile: expo-secure-store; desktop main: safeStorage (async API)
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}
export interface LoopbackReceiver {       // mobile: our Expo module; desktop main: node:http
  /** Binds 127.0.0.1 on a free port; every request is answered with `page`. Returns the port. */
  start(page: string): Promise<number>
  /** The request target (path and query) of the next GET request; rejects after `timeoutMs`. */
  next(timeoutMs: number): Promise<string>
  stop(): void
}
export interface BrowserLauncher {        // mobile: expo-web-browser; desktop main: shell.openExternal
  open(url: string): void
  close(): void                           // dismisses an in-app tab where there is one; else no-op
}
export interface Random {                 // mobile: expo-crypto; desktop main: node:crypto
  bytes(n: number): Uint8Array
  sha256(data: Uint8Array): Promise<Uint8Array>
}
export type SocketOpener =                // mobile: React Native WebSocket; desktop renderer: §7.3
  (url: string, protocols: string[], headers: Record<string, string>) => WebSocket
```

Adapter facts the spike established (ADR 0005, Spike results item 2):

- **Android freezes the app while the sign-in Custom Tab is in front**, so its loopback receiver
  holds a `shortService` foreground service (API 34+, about a 3-minute cap) from `start` until
  `stop`. Without it the callback reaches a frozen process and sign-in hangs.
- `expo-web-browser`'s `dismissBrowser()` returns `undefined` on Android, not a promise;
  `BrowserLauncher.close` must not chain on it.
- React Native has no Web Crypto (`crypto` is undefined), hence `Random`.

## 4. Sign-in

### 4.1 Methods

| Method | When | Token | Refresh |
|---|---|---|---|
| Browser sign-in ([ADR 0004](../adr/0004-native-sign-in-with-loopback-redirect.md)) | `providers()` is non-empty | Provider access token | Yes |
| Session token | The host's operator gave the user the deployment's session token (`HERMES_DASHBOARD_SESSION_TOKEN`); also available when public provider discovery requires a token | The pasted token | No |

The app never collects a password: password providers are handled by Hermes' own `/login` page in
the browser.

Both methods require a signed-out or expired state. While signed in, a new sign-in attempt fails
with `signInFailed` before opening the browser or writing credentials; changing accounts requires
explicit sign-out. A candidate session is unavailable to `bearer()` until `/api/auth/me` confirms it.

### 4.2 Browser sign-in, step by step

Hermes: `hermes_cli/dashboard_auth/routes.py` and `native_flow.py`. Reference client:
`apps/desktop/electron/native-oauth.ts`.

1. Generate a PKCE verifier (32 random bytes, base64url) and its S256 challenge, and a `state`
   (16 random bytes), from `Random`.
2. `LoopbackReceiver.start(page)`; `page` is a short "Signed in, return to Xolo" document.
3. `BrowserLauncher.open(
   {base}/auth/native/authorize?provider=<name>&code_challenge=<c>&code_challenge_method=S256&redirect_uri=http://127.0.0.1:<port>/callback&state=<s>)`.
   Hermes accepts only an IP-literal loopback redirect, so it is `127.0.0.1`, never `localhost`.
   With several providers the user picked one in our UI; Hermes shows its own chooser when
   `provider` is omitted.
4. The user signs in in the browser. Hermes redirects to `/callback?code=…&state=…` (or `?error=…`).
5. Read targets with `next()` until one is `GET /callback` with a `state` that matches (constant-time
   compare). Other paths (a favicon) are ignored. Then `stop()` and `BrowserLauncher.close()`.
6. `POST {base}/auth/native/token` with `{code, code_verifier}` →
   `{access_token, refresh_token, token_type:"Bearer", expires_at, provider, user_id}`. Any failure
   is a generic 400 (the code is consumed either way): report "sign-in failed, try again".
7. Save the `AuthSession` (§4.4) and confirm with `GET /api/auth/me`.

The flow is `signInWithBrowser(provider?: string, signal?: AbortSignal): Promise<Identity>`.
Aborting stops the receiver. It times out after 10 minutes. The UI disables the sign-in button while
a flow runs: a second flow would replace the first one's receiver.

Seen in the spike: Hermes keeps pending flows in memory, so a host restart during sign-in makes the
callback fail with Hermes' "Sign-in failed" page. Retrying works.

### 4.3 Loopback receiver contract

Every implementation binds `127.0.0.1` only, on port 0, and never another interface. It reads at
most 8 KiB per request, times out an idle connection after 10 s, and answers every request with
`page`. It keeps accepting until `stop()`, so a stray request does not end the flow; §4.2 decides
which request counts. A pending `start()` settles even if `stop()` is called before the bind
finishes, so cancellation can wait for the receiver to be released.

### 4.4 AuthSession and storage

```ts
export interface AuthSession {
  method: 'browser' | 'sessionToken'
  accessToken: Secret
  refreshToken?: Secret
  expiresAt?: number             // epoch ms; absent: does not expire
  provider?: string
  userId?: string
}
```

`HostSession` persists it through `SecretStore` under `hermes.auth.<hostId>`, serialised with the
secrets revealed only for that write. It never reaches the UI runtime on desktop, and never reaches
UI state anywhere; screens see `Identity` (display name, user id, provider).

If loading a protected session or deleting an unreadable value fails, the call reports a generic
storage error. The next auth operation retries loading; a rejected load is never cached permanently.

### 4.5 Credentials: a valid token on demand

`Credentials` is the only thing that hands out a bearer token:

- `bearer(): Promise<Secret>` returns the stored access token, refreshing first when it expires
  within 60 s.
- Refresh is **single-flight**: concurrent callers share one promise, and a refresh is skipped if the
  token is no longer the one that expired.
- `POST {base}/auth/native/refresh {refresh_token, provider}`:
  - 200: save the new session (Hermes rotates refresh tokens; the old one is dead).
  - 401 `{"error":"session_expired"}`: clear the store, move to `signedOut`.
  - 503: keep the tokens and throw `unreachable`; the caller retries later.
- An authenticated call that gets 401 refreshes once and retries once; a second 401 is
  `sessionExpired`.
- Session tokens never refresh; a 401 with a session token is `sessionExpired`.

Hermes accepts `Authorization: Bearer` for native-app tokens and for the deployment session token
(`hermes_cli/webapp_sign_in.py`, `dashboard_auth/middleware.py`).

`AuthState` is `{ kind: 'signedOut' } | { kind: 'signedIn'; identity } | { kind: 'expired' }`,
observable with `onAuthState(handler): () => void`.

### 4.6 Sign-out

Local only: clear the stored session and stop the gateway. Hermes' `/auth/logout` revokes cookie
sessions and has nothing to revoke for a bearer client; we do not call it. Native-app refresh tokens
expire on their own (30 days for the bundled password provider).

## 5. Tickets and the HostApi

### 5.1 HostApi

What the UI runtime may ask of the trusted runtime. It is the IPC surface on desktop (§7), so every
argument and result is plain JSON, and no method returns a token.

```ts
export interface HostApi {
  status(): Promise<HostStatus>
  providers(): Promise<Provider[]>
  authState(): Promise<AuthState>
  signInWithBrowser(provider?: string): Promise<Identity>
  signInWithToken(token: string): Promise<Identity>   // the token enters here and goes to the store
  cancelSignIn(): Promise<void>
  signOut(): Promise<void>
  mintTicket(): Promise<GatewayTicket>                 // §5.2
  request(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<unknown>
  socketPrep(): Promise<SocketPrep>                    // §5.3
}
export type GatewayTicket =
  | { kind: 'ticket'; ticket: string; expiresAt: number }  // single-use, 30 s
  | { kind: 'urlToken' }                                    // §5.2 step 3: socketPrep's URL carries the token
```

`cancelSignIn()` aborts this host’s pending sign-in, if any, and resolves after it has settled
and released the loopback receiver. Stored credentials are preserved.

A ticket is a short-lived, single-use credential for one socket; it crosses into the UI runtime
because the socket lives there. A token does not, with the one exception in §5.2 step 3.

### 5.2 Minting a ticket

One is minted immediately before every dial and never cached.

1. `POST {base}/api/webapp/socket-ticket?socket=gateway[&profile=<p>]` with the bearer →
   `{ticket, ttl_seconds}`. Only Hermes' `webapp` surface mints these.
2. On **404**: the host runs `gateway run` (the `gateway` or `dashboard` surface), whose policy sets
   `gateway_ticket=False` (`hermes_cli/web_server_surface.py`, `web_routers/webapp.py`). Fall back to
   `POST {base}/api/auth/ws-ticket`, which needs a provider session, and remember the choice for the
   host until the next restart of the app.

`/api/ws` redeems both kinds the same way. The spike ran against a `gateway run` host, so the
fallback is the path that was proven on every device (ADR 0005, Spike results item 3).

3. Only for a pasted session token, when neither endpoint mints a ticket for it: the gate also
   accepts the token itself as `?token=` on the upgrade, verified like the bearer header
   (`_ws_auth_reason` in `hermes_cli/web_server_chat.py`). Hermes Desktop's token mode dials this
   way. It puts a long-lived secret in a URL, so it is the last resort: `mintTicket` returns
   `{ kind: 'urlToken' }` instead of a ticket, `socketPrep` adds the token to the URL, socket URLs
   are never logged, and on desktop that one URL is the only way the token reaches the renderer.
   The live check in §11 confirms that `/api/auth/ws-ticket` refuses a deployment session token.

### 5.3 Socket preparation

`SocketPrep` is `{ url: string; headers: Record<string, string> }`: the `wss://` URL of
`{base}/api/ws` (`ws://` only where §3.2 allows) and the host's custom headers, revealed. The UI
runtime passes both to its `SocketOpener`. On desktop the headers do not cross at all: `socketPrep`
registers them with Electron main instead (§7.3) and returns an empty map.

The ticket goes in `Sec-WebSocket-Protocol: hermes-gateway-v1, hermes-gateway-ticket.<ticket>`,
never in the URL.

## 6. Staying connected: GatewayConnection

One `GatewayConnection` per host, in the UI runtime. It owns one vendored `JsonRpcGatewayClient` for
the host's lifetime, so the client's replay cursors survive reconnects. It decides when to dial,
which the vendored client never does.

### 6.1 Public surface

```ts
export class GatewayConnection {
  constructor(host: HostApi, openSocket: SocketOpener, options?: GatewayConnectionOptions)
  request<T>(method: string, params?: Record<string, unknown>, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<T>
  onEvent(handler: (event: GatewayEvent) => void): () => void
  onRequest(handler: ServerRequestHandler): () => void
  replayBarrier(sessionId: string): Promise<boolean>
  get state(): ConnectionState
  onState(handler: (state: ConnectionState) => void): () => void
  start(): void                             // begin connecting; idempotent
  stop(): void                              // close and stay closed
  wake(): void                              // the app returned to the foreground, or the network came back (§6.5)
  setShownSessions(sessionIds: readonly string[]): void  // replace the sessions currently on screen
  onResync(handler: (sessionIds: string[]) => void): () => void   // §6.4
}
export type ConnectionState =
  | { kind: 'idle' }
  | { kind: 'connecting'; attempt: number }
  | { kind: 'open' }
  | { kind: 'waiting'; retryInMs: number; last: DialEnd }
  | { kind: 'signInRequired' }
  | { kind: 'stopped' }
```

The vendored client stays private. `request` passes calls to it and turns what it throws into
`HermesError`: not connected (it rejects at once while the socket is down) is `notConnected`, a
JSON-RPC error answer is `rpc` with its code and message, and a deadline is `timeout`. So §3.5 holds
for gateway calls too. `onEvent`, `onRequest` and `replayBarrier` pass through to the client. Calls
are not queued across reconnects: a queued approval could land minutes late. `approval.respond` uses the vendored
`APPROVAL_RESPOND_TIMEOUT_MS` (300 s), Hermes' own approval window.

### 6.2 One dial

1. `host.mintTicket()` and `host.socketPrep()`.
2. Give the vendored client a `socketFactory` that calls
   `openSocket(prep.url, ['hermes-gateway-v1', 'hermes-gateway-ticket.' + ticket], prep.headers)`,
   then `client.connect(prep.url)`. With `urlToken` the protocols are `[]` and the URL carries the
   token: the pinned host selects no subprotocol on that path, and offering one makes Node reject
   the handshake. Confirmed by the live suite in [#41](https://github.com/AzaelCC/xolo-archive/issues/41). The client's connect timeout is 15 s (dial to the socket's open).
3. Watch the client's `onSocketClose` to learn why the socket ended:

```ts
export type DialEnd =
  | { kind: 'ticketRefused' }    // mint 401/403
  | { kind: 'upgradeRefused' }   // handshake 401/403, or close 4401 / 4403 / 4408
  | { kind: 'unavailable' }      // close 4404 (gateway disabled)
  | { kind: 'tryLater' }         // close 1013, 1012, 1001, or mint 5xx
  | { kind: 'heartbeatLost' }    // the vendored client's heartbeat deadline passed
  | { kind: 'networkLost'; cause: string }
  | { kind: 'closedByUs' }
```

The gateway refuses an upgrade with a close code: `4401` auth, `4403` host or origin (and, on
`/api/ws`, chat disabled), `4408` peer, `4404` disabled, `1013` cannot serve it now
(`_close_unless_sidecar_allowed` and `gateway_ws` in `hermes_cli/web_routers/chat_ws.py`,
`gateway/run_api.py`). It sends them before accepting, and an ASGI server answers a close before
accept with an HTTP 403, so a client usually sees a refused handshake, not the code. Only the
platform's error text names that status: React Native's error message carries it on Android
("Expected HTTP 101 response but was '403 Forbidden'") and on iOS. Chromium
gives no detail, so in Electron a refused handshake is `networkLost`. `networkLost` carries a cause
of our own, never the platform's text, which can hold the socket URL (§8).

A mint that fails with `sessionExpired` (or `signInFailed`: no credentials at all) ends the loop in
`signInRequired`. Other mint failures: 401 and 403 are `ticketRefused`; 5xx, 429 and an unreadable
answer are `tryLater`; no answer is `networkLost`; `cleartextRefused` is `unavailable`, since only
editing the host changes it.

**Origin.** React Native on Android sends an `Origin` built from the URL it dials; it matches the
host, so the gate passes it. Electron's renderer sends `app://xolo`, a non-web origin the gate
trusts. A proxy that rewrites `Host` without `Origin` turns every dial into `upgradeRefused`, as the
spike found (ADR 0005, Spike results item 3).

### 6.3 The loop

```
idle ──start()──▶ connecting ──open──▶ open ──dial ends──▶ waiting ──timer / wake()──▶ connecting
                     │                                        ▲
                     └──────────── dial fails ────────────────┘
any ──auth signedOut / sessionExpired──▶ signInRequired        any ──stop()──▶ stopped
```

- Delay: full jitter, 300 ms base, 15 s cap: after the n-th failed dial in a row, uniform in
  [0, min(15 s, 300 ms × 2^(n−1))). The attempt counter resets when a socket stayed open for 5 s;
  the dial after that drop is attempt 1 again, after a delay under 300 ms.
- `ticketRefused` or `upgradeRefused`: the next dial asks `host.authState()` before it mints;
  anything but `signedIn` goes to `signInRequired` and stops the loop. There is no forced refresh:
  the mint is an authenticated call, which refreshes once on a 401 (§4.5), so a sign-in that cannot
  be renewed shows up as `sessionExpired` from the mint, which also goes to `signInRequired`. A
  forced refresh would rotate tokens after a refusal that was not about them (every refusal is the
  same HTTP 403, §6.2) and would sign out a pasted session token, which cannot refresh. Decided on
  [#38](https://github.com/AzaelCC/xolo-archive/issues/38#issuecomment-7505667100).
- `unavailable`: wait at the cap.
- The app decides when the connection runs (foreground, or while a turn streams); this package only
  exposes `start`, `stop` and `wake`.

### 6.4 Resync after a reconnect

The vendored client already replays: on every open after the first it asks `session.events.since`
for each session it has a cursor for, parks live frames until that answer is in, and never emits an
event twice. These outcomes are not a complete replay, and it reports them in its own way:

- the server's ring overflowed (`truncated`): the client skips to the server's head;
- the server asks for a snapshot (including a changed canonical session epoch): the client drops
  the cursor and emits `session.replay_gap`;
- the legacy process epoch changes: the client drops legacy cursors and settles replay barriers
  without emitting a gap event;
- the server freed the ring: the answer is empty and `truncated`.

At the pin, when a canonical session's last socket drops, the host arms an orphan close using
`sessions.orphan_end_grace_s` (300 s by default). After the grace and once its turn settles,
`gateway/session_viewer_close.py` ends the orphan and releases its replay ring. The legacy
in-process backend instead uses `ws_orphan_reap_grace_s` (20 s by default) and
`tui_gateway/session_lifecycle.py`. Neither backend guarantees replay beyond its orphan grace;
recovery must be able to load a snapshot (§11).

Hence the rule from ADR 0005: **after every reconnect, each session the UI shows is resynced.**
The UI calls `setShownSessions(sessionIds)` whenever the set of sessions on screen changes,
including when `session.resume` returns a new runtime id; the connection copies and deduplicates
the ids. On each reconnect it snapshots that set and emits `onResync(sessionIds)` once all their
vendored replay barriers have settled. A socket lost before then emits nothing; the next reconnect
tries again. Sessions hidden while waiting are omitted. Newly shown sessions load their own
transcript normally. The first connection does not emit a resync. For each id, the screen's store:

1. calls `session.resume` with the stored session id. That re-attaches the session to the new
   socket, so events of a turn that is still running reach it, and returns the transcript and
   whether a turn is running;
2. adopts the **runtime session id** the answer returns, which can differ from the one before the
   drop; later events use it;
3. repaints from the returned transcript, which is authoritative.

A session dropped before its first event has no cursor and no replay; `session.resume` is the only
thing that recovers it. Hermes Desktop works the same way ("reconnect backstop", #94779 in
`apps/desktop/src/app/contrib/hooks/use-background-sync.ts`). Sessions are created without
`close_on_disconnect`, so a short drop keeps the session and its ring.

### 6.5 Waking up

A socket can survive a suspended app or a sleeping laptop as a zombie: open on our side, dead on the
server's. `wake()` probes it with `gateway.ping` (2 s deadline). Any JSON-RPC answer, including
an error, proves the socket is responsive. With no answer or a transport failure, it drops the
socket and dials now instead of waiting for the heartbeat. Either way it emits `onResync` for the
sessions on screen, since replies may have completed while the app slept (Hermes Desktop's #125532). The
mobile app calls `wake()` on returning to the foreground and on regaining the network; the desktop
app on resume from sleep, on `online`, and when a window is shown again.

Concurrent wakes share a probe. A successful probe snapshots the shown sessions and waits for
their replay barriers as in §6.4; a wake during a reconnect's pending resync shares that
notification. A failed probe resyncs after the replacement opens and its replay settles. While
waiting to retry, `wake()` skips the delay; while connecting it lets that dial finish. It does
nothing in `idle`, `stopped` or `signInRequired`; the app uses `start()` to begin connecting.

## 7. Desktop: two processes

Hermes' CORS admits only the host's own loopback pages, so the renderer cannot call a remote host
over HTTP, and Chromium's `WebSocket` cannot set headers (ADR 0005, Spike results item 3). The
desktop app therefore splits the package along `HostApi`: the trusted half runs in Electron main,
the gateway half in the renderer. Hermes Desktop is built the same way
(`ipcMain.handle('hermes:api')`).

### 7.1 Main

Main holds one `HostSession` per host, with `net.request` as its `HttpTransport` and `safeStorage`'s
async API as its `SecretStore`. `@xolo/hermes-client/ipc` exports
`serveHostApi(handle, sessions)`, which answers `HostApi` calls by host id. Errors cross as
`HermesErrorDetail`; a caller may pass an optional mapper for a failure `HermesErrorDetail` cannot
describe (without it such a failure is `unreachable`), which `@xolo/data` uses to carry an `AppApi`
`host` call's `DataError` kind.

The transport uses Chromium's network stack with `redirect: 'manual'` and `credentials: 'omit'`.
Normal HTTP responses retain their status, headers and body. On the `redirect` event it returns
that status and those headers with an empty body, then aborts without calling `followRedirect`:
host credentials must never follow a redirect. Redirect bodies are not used by the client.
`AbortSignal` cancels the underlying transaction, including while its body is arriving.

`net.fetch` cannot implement this contract: with the pinned Electron 45.6.1, a real 302 response
in manual mode rejects with "Redirect was cancelled", as in
[Electron #43715](https://github.com/electron/electron/issues/43715). Using `net.request` and allowing
an empty redirect body was approved for [#46](https://github.com/AzaelCC/xolo-archive/issues/46).

### 7.2 Renderer

The preload script exposes one bridge, `window.xoloDesktop`, through `contextBridge`: an
`invoke(method, args)` function, the events main sends (host changes, auth state, resume from
sleep), and the platform. Design 0002 §6's `AppApi` crosses on it (`@xolo/data/ipc`), and a
`HostApi` call is its `host` method with `[hostId, method, args]`: `createHostApiProxy` turns that
back into a `HostApi`, and `serveHostApi` answers it in main; the proxy takes an optional reader for
a failure the caller's own channel adds, which throws that failure's own error before the
`HermesErrorDetail` is parsed. Main answers only the top frame of the app's own window. The
renderer is sandboxed, with context isolation on, and loads from `app://xolo`, a privileged non-HTTP
scheme the gateway's origin check trusts.

### 7.3 Socket headers

`socketPrep` (§5.3) registers the host's custom headers with main, keyed by the socket URL prefix:
the socket URL without its query. Main adds them to the upgrade request in
`session.webRequest.onBeforeSendHeaders`. The renderer's `SocketOpener` is
`new WebSocket(url, protocols)`, and secret header values never enter the renderer.

The upgrade is matched by its URL and the window that opened it, and nothing else:
`onBeforeSendHeaders` does not see `Sec-WebSocket-Protocol`, so it cannot read the ticket
(checked with Electron 45.6.1). It does see the URL's query (the profile, and `token=` for a pasted
token), but a registration carries only the prefix, so the query is not matched either. Hosts that
share a base URL therefore share the prefix, whatever their profile or credentials. So:

- An upgrade matches a registration only if it is a WebSocket request from one of the app's
  windows, and its URL without query or fragment equals the prefix exactly. Sibling paths
  (`/api/ws-other`), longer paths, other schemes, ports and hosts never match.
- A registration is used once: the next matching upgrade takes the oldest one. One left unused
  expires after 10 s; every dial calls `socketPrep` again.
- A registration whose headers differ from one still waiting on the same prefix waits, and
  `socketPrep` with it, until that one is taken or expires. Registrations with the same headers do
  not wait. Two hosts on one base URL thus take turns, and each dial gets its own host's headers,
  at the cost of one dial waiting for the other's upgrade to start.

## 8. Security and privacy

- Tokens, refresh tokens, tickets and secret header values are `Secret`: a class whose
  `toString()`, `toJSON()` and Node `inspect` give `Secret(***)`. The value is revealed only where
  an HTTP header, a subprotocol or the store's write needs it.
- No secret appears in logs, error messages, `HermesErrorDetail` or UI state. Tests assert this by
  scanning captured logs and errors for the known test token.
- On desktop, tokens and refresh tokens exist only in main. The renderer sees tickets (single-use,
  30 s), except a pasted session token on a host that mints no ticket for it, which reaches the
  renderer inside one socket URL (§5.2 step 3).
- Socket URLs are never logged.
- No HTTP logging in release builds; debug logging redacts headers.
- The PKCE verifier and `state` never leave the trusted runtime except as the protocol requires.
- The loopback receiver binds `127.0.0.1` only.
- Lint rejects shadowed names (`no-shadow`): the spike found Metro's web minifier binding a
  shadowed default parameter to the wrong variable (ADR 0005, Spike results item 8).

## 9. Testing

| Part | How |
|---|---|
| Requests, errors, sign-in, tickets | A fake `HttpTransport` with scripted answers: status codes, malformed bodies, header handling, the 404 fallback |
| Cleartext gate | Table-driven tests over URLs |
| Path rule (§3.3) | Table-driven: absolute URLs, `//host`, backslashes, `..`, encoded separators, prefix escapes; each rejected before the transport sees a request, and never with a token attached |
| Refresh | Fake timers: early refresh, single-flight with N callers, `session_expired`, 503 |
| `GatewayConnection` | A scripted fake gateway behind a fake `SocketOpener`: drop, restart with a new epoch, truncate, free the ring, answer `session.resume`; fake timers throughout |
| IPC split | `serveHostApi` and `createHostApiProxy` wired through an in-memory `invoke`; errors and the no-token rule checked across it |
| Vendored client | Hermes' own tests, unchanged (ADR 0006) |
| Adapters | Desktop main's receiver and store in Node tests; the mobile native module by its platform's unit tests where cheap, and on devices |
| Against a real Hermes | `pnpm test:live`, opt-in via `XOLO_LIVE_URL` and `XOLO_LIVE_TOKEN`; never part of `pnpm check` |

The live suite covers status and providers, session-token sign-in, minting (and the fallback) and
dialling, `client.capabilities`, listing sessions, a prompt streamed to completion, and a mid-stream
drop longer than the grace window, recovered by `session.resume`. It cleans up the sessions it
creates. How to run a local Hermes for it goes in `docs/LIVE_TESTS.md`.

On devices, sign-in, the dial and a recovered drop are checked on Android, iOS and desktop before a
release, as in the spike.

## 10. Alternatives considered

- **The whole client in the renderer on desktop**, tokens included. One process, but a compromised
  renderer would hold long-lived tokens, and every HTTP call would still need main because of CORS.
- **Our own reconnect and replay** (the Kotlin design's §6). Hermes maintains replay in the vendored
  client and fixes it there; we add only what it leaves out: when to dial, and resync.
- **Replay only, no resync.** Fails for any drop longer than the host's grace window, which is most
  real drops (ADR 0005, Spike results item 4).
- **`/api/auth/ws-ticket` only.** Not socket-scoped and no profile binding; the webapp ticket is
  preferred where the host offers it (§5.2).
- **Queueing calls across reconnects.** Hides failures and can send a stale approval late.
- **Resolving host names for the cleartext gate.** Not possible from React Native without a native
  module; the opt-in covers the risk (§3.2).

## 11. Open questions and task map

Answered by checking the pinned host locally in [#41](https://github.com/AzaelCC/xolo-archive/issues/41),
and by reading its source in [#38](https://github.com/AzaelCC/xolo-archive/issues/38):

- **Does `POST /api/auth/ws-ticket` mint for a deployment session token?** No. On the private
  loopback listener of `gateway run`, `/api/auth/me` accepts that token, the webapp ticket route
  returns 404, and `/api/auth/ws-ticket` returns 401. `_require_session` in
  `hermes_cli/dashboard_auth/routes.py` requires a provider session. The token remains valid,
  so §5.2 step 3 remains necessary.

- **Does `gateway.ready` always carry `replay_epoch`?** Yes, the process epoch. Every `/api/ws`
  socket ends in `handle_ws` (`tui_gateway/ws.py`), whether served by the dashboard
  (`hermes_cli/web_routers/chat_ws.py`), the gateway (`gateway/run_api.py`) or the session relay,
  which forwards the gateway's frames; its `gateway.ready` always includes `replay_epoch`.
  Canonical sessions also stamp their own `replay_epoch` on each event and on the
  `session.events.since` answer, and the vendored client lets that one outrank the process epoch.
  A local real-host check in [#41](https://github.com/AzaelCC/xolo-archive/issues/41) also observed the
  non-empty process epoch in `gateway.ready`.
- **Can a client ask for a longer orphan grace?** No; it is a host setting. The supported
  gateway's canonical sessions use `sessions.orphan_end_grace_s` (default 300 s), read by
  `gateway/session_viewer_close.py`. Canonical `session.create` and `session.resume` do not
  accept `close_on_disconnect`. The legacy in-process backend instead reads
  `dashboard.ws_orphan_reap_grace_s` (environment `HERMES_TUI_WS_ORPHAN_REAP_GRACE_S`, default
  20 s) once at startup in `tui_gateway/server.py`. Zero disables the corresponding reaping.
  The local setup for [#41](https://github.com/AzaelCC/xolo-archive/issues/41) configures the canonical
  grace to 2 s. A canonical orphan close waits for the turn to settle, then releases its replay
  ring; recovery still calls `session.resume` for the authoritative transcript.

Tasks were sliced from this design in [#29](https://github.com/AzaelCC/xolo-archive/issues/29). The
issues carry the order (blocked-by links) and the scope of each.

| Section | Issue |
|---|---|
| §3 Foundation, `HermesError`, `Secret`, cleartext gate | [#35](https://github.com/AzaelCC/xolo-archive/issues/35) |
| §4 Sign-in, `Credentials` | [#36](https://github.com/AzaelCC/xolo-archive/issues/36) |
| §5 `HostApi`, tickets, socket preparation | [#37](https://github.com/AzaelCC/xolo-archive/issues/37) |
| §6.1–§6.3 `GatewayConnection`: dial and loop | [#38](https://github.com/AzaelCC/xolo-archive/issues/38) |
| §6.4–§6.5 Resync and wake | [#39](https://github.com/AzaelCC/xolo-archive/issues/39) |
| §7 Desktop IPC split: the package side | [#40](https://github.com/AzaelCC/xolo-archive/issues/40) |
| §7 Desktop IPC split: Electron's side | [#47](https://github.com/AzaelCC/xolo-archive/issues/47) (feature #10) |
| §3.6, §4.3 The platform adapters | [#44](https://github.com/AzaelCC/xolo-archive/issues/44), [#45](https://github.com/AzaelCC/xolo-archive/issues/45), [#46](https://github.com/AzaelCC/xolo-archive/issues/46) (feature #10) |
| §9 Live suite | [#41](https://github.com/AzaelCC/xolo-archive/issues/41) |
| Wrap-up: mark Implemented, reconcile `ARCHITECTURE.md` | [#11](https://github.com/AzaelCC/xolo-archive/issues/11) |
