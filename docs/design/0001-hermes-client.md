# Design 0001: hermes-client: connect, sign in and stay connected

- **Status:** Accepted
- **Feature issue:** [#9](https://github.com/AzaelCC/xolo-archive/issues/9)
- **PRD:** n/a (infrastructure)
- **Decisions:** [ADR 0002](../adr/0002-depend-on-hermes-only.md),
  [ADR 0003](../adr/0003-generate-contract-from-pinned-spec.md),
  [ADR 0004](../adr/0004-native-sign-in-with-loopback-redirect.md)

Sections are numbered so tasks can point at them. Hermes facts below are from hermes-agent at the
commit pinned in `spec/hermes/contract.properties` (`7e39facb`); file paths are in that repo. Code
sketches show the shape other tasks rely on; names may change in review, but only together with
this document while it is Accepted.

## 1. Context and goals

`:protocol` already gives us generated contract types, `JsonRpcChannel` (requests, server requests,
heartbeat, capabilities handshake) and `ReconnectBackoff`. It does no I/O. `:hermes-client` adds
everything between "the user typed a URL" and "a live, typed gateway connection that never loses an
event":

- the HTTP foundation: host configuration, transport security, one shared HTTP client, errors;
- sign-in and keeping it alive;
- minting a ticket and dialling the gateway WebSocket;
- reconnecting and replaying missed events;
- an opt-in live test suite against a real Hermes.

**Goals.** Correct before fast: no lost or duplicated events, no hanging calls, no secret in a log.
Pure Kotlin, so all of it is tested on the JVM with virtual time.

**Non-goals.** Android pieces (Custom Tabs, connectivity callbacks, Keystore): `:hermes-client`
defines interfaces for them and `:data` and `:app` implement them ([design 0002](0002-device-data-and-first-app.md)).
Persistence of anything. UI. Push. Plugin routes.

## 2. Overview

```
            :app / :feature-*           (view models: state only, never secrets)
                    │
          ┌─────────▼──────────┐
          │ HermesHostClient   │  one per host: http + auth + gateway, a CoroutineScope it owns
          └─┬────────┬───────┬─┘
            │        │       │
     ┌──────▼──┐ ┌───▼────┐ ┌▼──────────────┐
     │HermesHttp│ │Auth    │ │GatewayClient  │  reconnect loop, replay, event flow  (§6)
     │ (§3)     │ │ (§4)   │ │  └ GatewayDial│  one ticket + one socket + channel   (§5)
     └─────┬────┘ └───┬────┘ └──────┬────────┘
           │          │             │
           └──── OkHttp (one shared client, derived per host) ───┘
                                    │
                              :protocol (JsonRpcChannel, contract types, ReconnectBackoff)

Interfaces implemented outside the module:
  CredentialStore (:data)   BrowserLauncher (:app)   NetworkMonitor (:app)
```

Package layout under `io.github.azaelcc.xolo.hermes`: `http`, `auth`, `gateway`, and the root for
`HermesHostClient` and `HostConfig`. Everything is `internal` unless listed in this document as
public.

## 3. HTTP foundation

### 3.1 Host configuration

```kotlin
public data class HostConfig(
    val id: HostId,                 // stable local id, assigned by :data
    val baseUrl: HttpUrl,           // https://host[:port][/prefix]; the prefix is kept on every path
    val customHeaders: List<CustomHeader> = emptyList(),
    val allowCleartext: Boolean = false,
    val profile: String? = null,    // Hermes profile to open; null = the gateway's default
)
public data class CustomHeader(val name: String, val value: Secret)
```

`Secret` is a value class whose `toString()` is `"Secret(***)"`; it is how every token, ticket and
secret header value travels inside the module (§8).

### 3.2 Transport security

Cleartext `http://` is refused unless **both**: the host opted in (`allowCleartext`), and its address
is loopback, private LAN (`10/8`, `172.16/12`, `192.168/16`, `fc00::/7`, `fe80::/10`), Tailscale
CGNAT (`100.64.0.0/10`) or a `*.ts.net` name. The check runs on the parsed URL before any socket is
opened; a host name other than `*.ts.net` is resolved first and every resolved address must be
allowed. HTTPS uses the platform's trust store; no custom pinning in Phase 0.

This policy is the only cleartext gate in the app: the platform's network security config allows
cleartext and relies on it ([design 0002 §7.3](0002-device-data-and-first-app.md#73-network-security-config)).

### 3.3 One HTTP client

One `OkHttpClient` per process, derived per host with `newBuilder()` (shared pool and dispatcher).
Per host it adds an interceptor that:

- adds the host's custom headers;
- drops user headers Hermes manages itself: `Authorization`, `Cookie`, `Host`,
  `X-Hermes-Session-Token`, `X-Hermes-Gateway-Ticket`, `X-Hermes-Window-Ticket` (case-insensitive);
- adds `Authorization: Bearer <token>` when the call is authenticated (§4.6).

Timeouts: connect 15 s, read 30 s; the WebSocket uses its own (§5).

### 3.4 Public endpoints

| Call | Endpoint | Notes |
|---|---|---|
| `status()` | `GET /api/status` | Reachability and version |
| `providers()` | `GET /api/auth/providers` | `{providers:[{name, display_name, supports_password}]}`. An empty list is valid (session-token-only or loopback deployments). 503: no provider registered |

Responses decode with `GatewayJson` (ignore unknown keys).

### 3.5 Errors

Nothing from OkHttp or kotlinx.serialization crosses the module's public API. Every call returns
`HermesResult<T>` (or throws `HermesException` carrying one `HermesError`; pick one style in #1 and
use it everywhere):

```kotlin
public sealed interface HermesError {
    data class Unreachable(val cause: String) : HermesError      // DNS, connect, timeout
    data class Tls(val cause: String) : HermesError
    data object CleartextRefused : HermesError
    data object Unauthorized : HermesError                       // 401 other than session_expired
    data object SessionExpired : HermesError                     // must sign in again (§4)
    data class RateLimited(val retryAfter: Duration?) : HermesError   // 429
    data class Server(val status: Int) : HermesError             // 5xx
    data class Unexpected(val status: Int) : HermesError         // other 4xx
    data class Malformed(val detail: String) : HermesError       // body did not decode
}
```

## 4. Sign-in

### 4.1 Methods

| Method | When | Token | Refresh |
|---|---|---|---|
| Browser sign-in ([ADR 0004](../adr/0004-native-sign-in-with-loopback-redirect.md)) | `providers()` is non-empty | Provider access token | Yes |
| Session token | The host's operator gave the user the deployment's session token (`HERMES_DASHBOARD_SESSION_TOKEN`); the only option when `providers()` is empty | The pasted token | No |

The app never collects a password: password providers are handled by Hermes' own `/login` page
inside the browser flow.

### 4.2 Browser sign-in, step by step

Hermes: `hermes_cli/dashboard_auth/routes.py` and `native_flow.py`. Reference client:
`apps/desktop/electron/native-oauth.ts`.

1. Generate a PKCE verifier (32 random bytes, base64url) and its S256 challenge, and a `state`
   (16 random bytes), all from `SecureRandom`.
2. Start a `LoopbackReceiver` (§4.3) and get its port.
3. Ask the `BrowserLauncher` to open
   `GET {base}/auth/native/authorize?provider=<name>&code_challenge=<c>&code_challenge_method=S256&redirect_uri=http://127.0.0.1:<port>/callback&state=<s>`.
   With several providers the user picked one in our UI; Hermes also shows its own chooser when
   `provider` is omitted.
4. The user signs in in the browser. Hermes redirects to
   `http://127.0.0.1:<port>/callback?code=…&state=…` (or `?error=…`).
5. The receiver checks `state` (constant-time compare), answers with a small "Return to Xolo" page,
   and stops.
6. `POST {base}/auth/native/token` with `{code, code_verifier}` →
   `{access_token, refresh_token, token_type:"Bearer", expires_at, provider, user_id}`. Any failure
   is a generic 400 (the code is consumed either way): report "sign-in failed, try again".
7. Store the `AuthSession` (§4.5) through the `CredentialStore` and confirm with `GET /api/auth/me`.

The whole flow is one `suspend fun signInWithBrowser(provider: String?): HermesResult<Identity>`.
Cancelling the coroutine stops the receiver. The flow times out after 10 minutes.

### 4.3 Loopback receiver

A `ServerSocket` bound to `127.0.0.1` on port 0, plain JVM, no HTTP library. It accepts connections
until one is a well-formed `GET /callback?...` (other paths get 404 and are ignored, so a browser's
favicon request does not end the flow), answers it, and closes. It reads at most 8 KiB per request
and times out idle connections after 10 seconds. It is never bound to any other interface.

### 4.4 Platform interfaces

```kotlin
public fun interface BrowserLauncher {        // :app implements with Custom Tabs
    public suspend fun open(url: HttpUrl)
}
public interface CredentialStore {            // :data implements with the Keystore; tests use memory
    public suspend fun load(host: HostId): AuthSession?
    public suspend fun save(host: HostId, session: AuthSession)
    public suspend fun clear(host: HostId)
}
```

### 4.5 AuthSession

```kotlin
public data class AuthSession(
    val method: SignInMethod,          // BROWSER or SESSION_TOKEN
    val accessToken: Secret,
    val refreshToken: Secret?,         // null for session tokens
    val expiresAt: Instant?,           // null: does not expire
    val provider: String?,
    val userId: String?,
)
```

It is public only so `:data` can persist it; it never reaches view models (they see `Identity`:
display name, user id, provider).

### 4.6 Credentials: a valid token on demand

`Credentials` is the only thing in the module that hands out a bearer token:

- `suspend fun bearer(): Secret` returns the stored access token, refreshing first when it expires
  within 60 seconds.
- Refresh is **single-flight**: concurrent callers wait on one refresh (a `Mutex` plus a check that
  the token is still the one that expired).
- `POST {base}/auth/native/refresh {refresh_token, provider}`:
  - 200: save the new session (Hermes rotates refresh tokens; the old one is dead).
  - 401 `{"error":"session_expired"}`: clear the store, emit `AuthState.SignedOut`.
  - 503: keep the tokens, return `Unreachable`; the caller retries later.
- An authenticated call that gets 401 refreshes once and retries once; a second 401 is
  `SessionExpired`.
- Session tokens never refresh; a 401 with a session token is `SessionExpired`.

Every authenticated HTTP call sends `Authorization: Bearer <token>`. Hermes accepts that for
native-app tokens and for the deployment session token (`hermes_cli/webapp_sign_in.py`,
`dashboard_auth/middleware.py`).

`AuthState` (`SignedOut`, `SignedIn(identity)`, `Expired`) is exposed as a `StateFlow`.

### 4.7 Sign-out

Local only: clear the `CredentialStore` and close the gateway. Hermes' `/auth/logout` revokes
cookie sessions and has nothing to revoke for a bearer client; we do not call it. Native-app
refresh tokens expire on their own (30 days for the bundled password provider).

## 5. Gateway connection: one dial

`GatewayDial` is one attempt: ticket, socket, channel. It never retries; §6 does.

### 5.1 Ticket

`POST {base}/api/webapp/socket-ticket?socket=gateway[&profile=<p>]` with the bearer →
`{ticket, ttl_seconds}` (`hermes_cli/web_routers/webapp.py`). Tickets are single-use and live 30
seconds, so one is minted immediately before every dial and never cached.

We use this endpoint rather than the older `POST /api/auth/ws-ticket` because it is the one the
gateway's web app uses: it is scoped to one socket, it binds a profile, and it works with a session
token on loopback binds, where `/api/auth/ws-ticket` requires a provider session.

### 5.2 Socket

Dial `wss://{host}{prefix}/api/ws` (`ws://` only where §3.2 allows) with
`Sec-WebSocket-Protocol: hermes-gateway-v1, hermes-gateway-ticket.<ticket>`, plus the host's custom
headers. The ticket is never put in the URL. Hermes answers with `hermes-gateway-v1` only. Connect
timeout 15 seconds (the time from dial to `gateway.ready`).

### 5.3 Wiring the channel

- On open: `channel.attach(transport)`; frames go to `channel.handleFrame(text)` in arrival order on
  one coroutine (a single-consumer `Channel<String>` fed from OkHttp's callback thread).
- `transport.send` is `WebSocket.send`, which is thread-safe; a `false` return detaches.
- On close or failure: `channel.detach(error)`, which fails pending calls with
  `GatewayNotConnectedException`.
- `JsonRpcChannel.Listener.onHeartbeatFailure` closes the socket (code 4000, "heartbeat").

### 5.4 Why a dial ended

```kotlin
public sealed interface DialEnd {
    data object TicketRefused : DialEnd          // mint returned 401/403
    data object UpgradeRefused : DialEnd         // handshake 401/403, or close 4401 / 4403 / 4408
    data object Unavailable : DialEnd            // mint 404 (surface has no gateway), close 4404
    data object TryLater : DialEnd               // close 1013, 1012, 1001, or mint 5xx / 503
    data object HeartbeatLost : DialEnd
    data class NetworkLost(val cause: String) : DialEnd
    data object ClosedByUs : DialEnd
}
```

The gateway refuses upgrades either before accepting (an HTTP 403 handshake) or right after (close
codes `4401` auth, `4403` host or origin, `4408` peer, `4404` disabled; `hermes_cli/web_server_chat.py`).
Both map to the cases above.

## 6. Staying connected: GatewayClient

One `GatewayClient` per host. It owns the reconnect loop and replay, and is what the rest of the
app talks to. Replay follows `apps/shared/src/json-rpc-gateway.ts` (MIT); differences from it are
listed in §6.6. Credit the source in the file header and in `NOTICE`.

### 6.1 Public surface

```kotlin
public class GatewayClient {
    public val state: StateFlow<ConnectionState>
    public val events: Flow<GatewayEvent>                  // live and replayed, in seq order per session
    public suspend fun <P, R> call(method: RpcMethod<P, R>, params: P, timeout: Duration = …): R
    public fun onRequest(handler: ServerRequestHandler): () -> Unit
    public suspend fun replayBarrier(sessionId: String): Boolean   // §6.5
    public fun start()                                     // begin connecting; idempotent
    public fun stop()                                      // close and stay closed
}
public sealed interface ConnectionState {
    data object Idle : ConnectionState
    data class Connecting(val attempt: Int) : ConnectionState
    data object Open : ConnectionState
    data class Waiting(val retryIn: Duration, val last: DialEnd) : ConnectionState
    data object SignInRequired : ConnectionState
    data object Stopped : ConnectionState
}
```

`call` while not `Open` fails fast with `GatewayNotConnectedException`; callers do not queue calls
across reconnects. `approval.respond` uses a 300-second timeout to match Hermes' own approval window.

### 6.2 The loop

```
Idle ──start()──▶ Connecting ──gateway.ready──▶ Open ──dial ends──▶ Waiting ──timer/network──▶ Connecting
                      │                                                ▲
                      └──────────────── dial fails ───────────────────┘
any ──Credentials SignedOut──▶ SignInRequired          any ──stop()──▶ Stopped
```

- Delay: `ReconnectBackoff.delay(attempt)` (full jitter, 300 ms base, 15 s cap). The attempt
  counter resets when a socket stayed open for `STABLE_OPEN` (5 s).
- `TicketRefused` or `UpgradeRefused`: force a credential refresh, then retry. If the refresh says
  `SessionExpired`, go to `SignInRequired` and stop looping.
- `Unavailable`: wait at the backoff cap; it rarely fixes itself quickly.
- `NetworkMonitor` (implemented by `:app`) reports availability. While the network is down, stay in
  `Waiting` without dialling; when it returns, dial immediately instead of finishing the timer.
- `:app` decides when the client runs (foreground, or while a turn is streaming); this module only
  exposes `start` and `stop`.

### 6.3 Cursors

- Per session: `lastSeenSeq` (from each event's `seq`) and, when the event carries one, the
  session's own `replay_epoch`. Per process: the epoch from `gateway.ready`'s
  `payload.replay_epoch`.
- A session's own epoch outranks the process epoch. When the process epoch changes (Hermes
  restarted), cursors of sessions without their own epoch are dropped; when a session's epoch
  changes, that session's cursor is dropped.
- At most 256 cursors, least recently advanced retired first. A retired cursor emits a synthetic
  `session.replay_gap` for its session, so a screen still showing it re-snapshots.
- Cursors live in memory. After the process dies, screens load history fresh ([design 0002 §6.3](0002-device-data-and-first-app.md#63-after-process-death)).

### 6.4 Replay after a reconnect

On every `Open` after the first, for each session with a cursor, in parallel:

1. **Park** live events for that session that arrive before its replay finishes.
2. Call `session.events.since {session_id, last_seen, replay_epoch?}` (the session's own epoch
   only, never the process epoch), with a 10-second timeout.
3. Interpret the answer:
   - epoch changed, or `snapshot_required`: drop the cursor and emit `session.replay_gap`;
   - `truncated: true`: the server lost part of the window; skip to its `latest_seq` and emit
     `session.replay_gap` so the screen re-snapshots;
   - otherwise emit each returned event with `replayed = true`, but only if its `seq` is above the
     cursor.
   - error `not_found`: the session is gone; drop the cursor.
   - any other error or timeout: keep the cursor; the next reconnect tries again.
4. **Flush** the parked events, again only those above the cursor.

`open_requests` in the answer are re-delivered by `JsonRpcChannel` already. A dial that ends during
replay cancels it (a generation counter), and nothing from the old dial is emitted afterwards.

**Invariant:** each `(session, seq)` is emitted at most once, in increasing `seq` order per session.
A gap the client cannot fill is always reported as `session.replay_gap`, never silently skipped.

### 6.5 Replay barrier

A screen that loads history over REST while a replay is in flight could paint stale state.
`replayBarrier(sessionId)` suspends until that session's replay and parked events are flushed, and
returns `true` (proceed) or `false` (the socket dropped; read again after the next `Open`). It
returns `true` immediately for sessions without a cursor.

### 6.6 Differences from json-rpc-gateway.ts

- The reconnect loop lives here; in Hermes' TypeScript it lives in the desktop app's hooks.
- Flows and coroutines instead of callback sets.
- The 256-cursor limit, epoch rules and replay timeouts are kept as they are.

## 7. HermesHostClient

`HermesHostClient(config, credentialStore, browser, network, scope)` assembles the parts for one
host and exposes `http`, `auth` (`AuthState`, sign-in, sign-out) and `gateway`. It owns a child
`CoroutineScope`; `close()` cancels it, stops the gateway and releases nothing else (the OkHttp
client is shared). One instance per host, held by `:app`.

## 8. Security and privacy

- Tokens, refresh tokens, tickets and secret header values are `Secret` everywhere in the module.
  They are unwrapped only at the point of writing an HTTP header or subprotocol.
- No secret appears in `toString()`, logs, exception messages or `HermesError`. Tests assert this
  by scanning captured logs and exception messages for the known test token.
- No HTTP logging interceptor in release builds; in debug builds, headers are redacted.
- The PKCE verifier and `state` never leave the process except as the protocol requires.
- The loopback receiver binds `127.0.0.1` only and accepts one valid callback.

## 9. Testing

| Part | How |
|---|---|
| HTTP, sign-in, tickets | OkHttp `MockWebServer`: status codes, malformed bodies, header handling |
| Cleartext policy | Table-driven unit tests over addresses and names |
| Loopback receiver | Real socket on `127.0.0.1` in a JVM test: wrong `state`, `error=`, stray paths, timeout |
| Refresh | Virtual time: expiry ahead of time, single-flight with N callers, `session_expired`, 503 |
| Dial | `MockWebServer` WebSocket: subprotocols, no ticket in the URL, round trip, refusals |
| Reconnect and replay | A scripted fake gateway (in `src/testFixtures`) that can drop, restart with a new epoch, truncate and answer `session.events.since`; virtual time throughout |
| Against real Hermes | `:hermes-client:liveTest`, opt-in via `XOLO_LIVE_URL` and `XOLO_LIVE_TOKEN`; never part of `check` |

The live suite covers status and providers, session-token sign-in, minting and dialling,
`client.capabilities`, listing sessions, a prompt streamed to completion, and a mid-stream drop with
replay. It cleans up the sessions it creates. How to run a local Hermes for it goes in
`docs/LIVE_TESTS.md`.

## 10. Alternatives considered

- **Ktor client instead of OkHttp.** Multiplatform, but we target Android only, OkHttp is what the
  platform ecosystem standardises on, and `MockWebServer` is the best fake we have for both HTTP and
  WebSocket.
- **`/api/auth/ws-ticket`.** Not socket-scoped, no profile binding, and needs a provider session
  (§5.1).
- **Queueing calls across reconnects.** Hides failures from the UI and can send a stale action
  (an approval) minutes late. Callers retry explicitly instead.
- **Persisting replay cursors.** Only helps after process death, when screens re-snapshot anyway.
  Revisit if Phase 1 shows a need.

## 11. Open questions and task map

Open questions (the task that meets one answers it in its PR and updates this section):

- Result type or exceptions for the public API (§3.5): decided in #1.
- Whether `gateway.ready` always carries `replay_epoch` on canonical gateways, or only per session:
  observed in #4 and in the live suite.

| Section | Issue |
|---|---|
| §3 HTTP foundation, `HermesError`, `Secret`, module setup | [#1](https://github.com/AzaelCC/xolo-archive/issues/1) |
| §4 Sign-in, `Credentials`, `CredentialStore`, `BrowserLauncher` | [#2](https://github.com/AzaelCC/xolo-archive/issues/2) |
| §5 One dial | [#3](https://github.com/AzaelCC/xolo-archive/issues/3) |
| §6 `GatewayClient`: loop, cursors, replay, barrier; §7 | [#4](https://github.com/AzaelCC/xolo-archive/issues/4) |
| §9 Live suite | [#6](https://github.com/AzaelCC/xolo-archive/issues/6) |
| Wrap-up: mark Implemented, reconcile `ARCHITECTURE.md` | [#11](https://github.com/AzaelCC/xolo-archive/issues/11) |
