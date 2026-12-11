# Design 0002: On-device data and the first end-to-end app

- **Status:** Implemented
- **Feature issue:** [archive #10](https://github.com/AzaelCC/xolo-archive/issues/10)
- **PRD:** n/a (Phase 0 proves the foundation; Phase 1's PRD shapes the real chat experience)
- **Decisions:** [ADR 0004](../adr/0004-native-sign-in-with-loopback-redirect.md),
  [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md)
- **Builds on:** [design 0001](0001-hermes-client.md)

Sections are numbered so tasks can point at them. Code sketches show the shape other tasks rely on.
This rewrite replaces the Kotlin design (see git history). Section 11 records the implementation
and verification differences found at wrap-up.

## 1. Context and goals

Design 0001 gives us `@xolo/hermes-client`, which needs a few things from each platform: a
`SecretStore`, a `LoopbackReceiver`, a `BrowserLauncher`, an `HttpTransport`, `Random` and a
`SocketOpener` (design 0001 §3.6), and someone to call `wake()` (§6.5). This design provides those,
stores hosts and a small session cache, and wires a deliberately plain app that proves the whole
stack on every platform: iPhone, iPad and Android (Expo), Windows, macOS and Linux (Electron).

**Goals.** Several hosts per install in the data model from day one. Secrets in the platform's
protected store and never written in plaintext. One app, the same screens everywhere, that meets the
Phase 0 exit criteria in [ROADMAP.md](../ROADMAP.md#phase-0-foundation).

**Non-goals.** Visual design, rich content (Markdown, math, Mermaid, `::preview`), attachments,
approvals UI, transcript caching: Phase 1. Desktop-only layouts beyond one window. Push.

## 2. Overview

```
 UI runtime (mobile: the app's JS; desktop: the renderer)
   screens ── stores (§7.3) ── GatewayConnection per open host        (design 0001 §6)
      │            │
      │            └── AppApi (§6) ── desktop: IPC proxy (design 0001 §7)
 Trusted runtime (mobile: the app's JS; desktop: Electron main)
      AppApi implementation
        ├── HostRepository, SessionCache  ── DocumentStore (§3)
        ├── HostSession per host          (design 0001 /host)
        └── SecretStore (§4)
```

On mobile both halves run in the one JS runtime and `AppApi` is a plain object. On desktop the
trusted half runs in Electron main, as design 0001 §7 lays out, and the renderer reaches it through
the same IPC bridge.

## 3. Documents: hosts and the session cache

Phase 0 stores a handful of small records: hosts, their non-secret settings and the latest session
list per host. They are JSON documents behind one interface:

```ts
export interface DocumentStore {      // mobile: expo-sqlite's key-value store; desktop main: a JSON file
  get<T>(key: string): Promise<DocumentRead<T>>
  set<T>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
  keys(prefix: string): Promise<string[]>
  reset(): Promise<void>                  // confirmed Reset Xolo only; deletes every document
}
export type DocumentRead<T> =
  | { kind: 'absent' }
  | { kind: 'ok'; value: T }
  | { kind: 'unreadable' }                 // present but does not parse
  | { kind: 'newer'; schema: number }      // written by a newer version of the app
```

- **Mobile:** `expo-sqlite/kv-store`, so the database already exists when Phase 1's transcript cache
  wants tables and queries.
- **Desktop:** one `data.json` in Electron's `userData`, written atomically (write a temporary file,
  then rename) and serialised through one queue.

Every document carries `schema: 1`; a migration is a function from one version to the next, run on
read. **Absent and broken are different.** A document that is `unreadable` or `newer` is never
treated as absent: the app does not write over it and does not run the first-launch cleanup (§4.3).
The hosts screen says the data comes from a newer version of Xolo (or could not be read) and offers
only "Reset Xolo", which deletes everything after a confirmation.

`delete(key)` removes only that document. If the desktop container itself cannot be parsed,
`get` reports `unreadable`, and ordinary writes, deletion and key enumeration fail without changing
the file. Only `reset()` may replace the whole container without reading it. It shares the write
queue and replaces the file atomically, so a failed reset leaves the previous bytes intact.

`createDocumentStore` supplies reset by enumerating raw storage keys and deleting them, without
schema checks. A platform can provide `DocumentStorage.reset()` to bypass enumeration; desktop
uses this hook to recover corrupt containers. The confirmed `AppApi.reset()` flow clears secrets
before calling `DocumentStore.reset()`. No ordinary repository action calls document reset.

### 3.1 Data model

```ts
// key "hosts"
interface HostsDocument { schema: 1; hosts: StoredHost[] }
interface StoredHost {
  id: HostId                    // a random UUID
  displayName: string
  baseUrl: string               // normalised: scheme, host, port, path prefix; no trailing slash
  allowCleartext: boolean
  profile?: string
  headerNames: string[]         // values are secrets (§4)
  createdAt: number             // epoch ms
  lastUsedAt: number
}

// key "sessions.<hostId>"
interface SessionListDocument {
  schema: 1
  fetchedAt: number
  sessions: Array<{ sessionId: string; title?: string; preview?: string; updatedAt: number }>
}
```

Header values live only in the `SecretStore`; the document records which headers exist. Many custom
headers are credentials (Cloudflare Access service tokens), so we do not try to tell which are.

Whether a host is signed in is **not** stored here. The `AuthSession` in the `SecretStore` is the only
record, and `HostSession` owns it (design 0001 §4.4–§4.6); screens learn the state from
`HostApi.authState()` and its change events (§6). So an expired session or an unreadable secret
shows as signed out with nothing to keep in sync.

```ts
// key "install"
interface InstallDocument { schema: 1; installId: string; createdAt: number }
```

## 4. Secrets

`SecretStore` is design 0001 §3.6's interface. Keys are `hermes.auth.<hostId>` (the `AuthSession`,
design 0001 §4.4) and `host.header.<hostId>.<n>` (a custom header's value, `n` its index in
`headerNames`). Keys use only letters, digits, `.`, `-` and `_`, which every backend accepts.

### 4.1 Mobile: expo-secure-store

- iOS: the Keychain, with `keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. "After first
  unlock" lets the app reconnect in the background; "this device only" keeps secrets out of backups
  and off other devices.
- Android: values encrypted with a key in the Android Keystore. The app's backup rules exclude the
  store (`expo-secure-store`'s backup and data-extraction rules, as in the spike's build).
- No biometric or user-authentication requirement: the app must reconnect without the user present.
- Values stay well under the store's practical size limit (about 2 KB per item on iOS); an
  `AuthSession` with both tokens is well under 1 KB.

### 4.2 Desktop: safeStorage, in main only

- Values are encrypted with Electron's `safeStorage` (the async API; the sync one is deprecated) and
  written base64 to `secrets.json` in `userData` with mode `0600`.
- On Linux `safeStorage` can fall back to `basic_text`, which is not encryption. When
  `getSelectedStorageBackend()` is `basic_text` the app does not persist secrets: tokens are kept in
  memory for the run, and the hosts screen says that sign-in will not survive a restart until a
  keyring (Secret Service or KWallet) is available.
- The renderer never reads `secrets.json` and has no API that returns a secret.

### 4.3 When a secret cannot be read, and reinstalls

A key can be lost: a restore to a new phone or an OS keyring reset. A value that does not decrypt or
parse is deleted and treated as absent: `HostSession` reports `signedOut` and the user signs in
again. It is never retried in a loop or logged with its contents.

The opposite also happens: on iOS, Keychain items survive uninstalling the app while its database
does not, so a reinstall would find secrets for hosts it no longer knows. Secret stores cannot list
their keys, so the app keeps its own index in the same store, so it shares the secrets' lifetime: a
fixed key `xolo.hosts` holding the ids of hosts that may have secrets. From a host id every key
follows: `hermes.auth.<hostId>` and `host.header.<hostId>.<n>` for `n` below the per-host header cap
(8). At about 40 bytes per id the index stays under §4.1's limit for the 32 hosts Phase 0 allows.

The value and the index are separate writes with no transaction, so the order keeps the index a
**superset** of what is stored, which is all the cleanup needs:

- before the first secret of a host is written, its id is added to the index;
- when a host is removed, its values are deleted first and its id leaves the index last.

A crash between two steps leaves an id whose keys may already be gone; deleting a missing key is not
an error.

On launch, before anything else reads a secret:

- `install` is `ok`: normal start.
- `install` is `absent`: a fresh install, or a reinstall that kept the Keychain. Delete every key of
  every host in `xolo.hosts`, then the index, then write a new `install` document.
- `install` is `unreadable` or `newer`: change nothing (§3).

On desktop both stores sit in `userData` and survive or disappear together, so the cleanup finds
nothing to do there; it runs the same way for simplicity.

### 4.4 Writes

Every write to the `SecretStore`, for any host, goes through one queue (one promise chain): the
index is a single read-modify-write record shared by all hosts, and a token refresh and a sign-out
must not interleave either. Writes are rare (sign-in, refresh, editing a host), so one queue costs
nothing. Removing a host deletes its secrets, then its index entry, then its document entry.

## 5. Repositories and cache

### 5.1 Hosts

```ts
export interface HostRepository {
  list(): Promise<HostSummary[]>               // id, display name, URL; no secret, no auth state
  onChange(handler: () => void): () => void
  add(draft: HostDraft): Promise<HostId>       // validates the URL and design 0001 §3.2's cleartext rule;
                                               // at most 32 hosts and 8 headers per host (§4.3)
  update(id: HostId, draft: HostDraft): Promise<void>
  remove(id: HostId): Promise<void>            // secrets, session cache, then the entry
  markUsed(id: HostId): Promise<void>
  config(id: HostId): Promise<HostConfig>      // with header values; trusted runtime only
}
export interface HostDraft {
  baseUrl: string; displayName?: string; allowCleartext: boolean; profile?: string
  headers: Array<{ name: string; value: string }>   // values go straight to the SecretStore
}
```

`config()` is called only by the code that builds a `HostSession`, in the trusted runtime. The hosts
screen shows each host's sign-in state from that host's `HostApi.authState()` (§6), not from this
repository.

`HostSummary` is `{ id, displayName, baseUrl, allowCleartext, profile?, headerNames, lastUsedAt }`:
what the edit form needs, and never a header value. Because the UI never sees header values, an
update replaces all of them. A URL is stored as `scheme://host[:port][/prefix]` without a trailing
slash, `http` or `https` only, with no user name, query or fragment, and must pass design 0001
§3.2's gate through the same `hostUrl` check every request uses. Header names must be valid HTTP
tokens, unique regardless of case and not one Hermes Agent manages (`MANAGED_HEADERS`); values are
non-empty and on one line. An empty display name becomes the URL's host. A saved name equal to that
host counts as derived: the edit form (`editableDisplayName`) leaves the name field empty, so a
changed URL gives the host its new name, while a typed name is prefilled and kept.

- **A changed URL signs the host out.** `update` deletes the stored `AuthSession` when the URL
  changes, after aborting any sign-in under way, so a token is never sent to a host that did not
  issue it.
- **A missing header value is an error.** If a header's value cannot be read (§4.3), `config()`
  fails with `missingSecret` and the host must be edited, rather than sending requests the proxy
  would refuse with a less useful error.
- Failures are `DataError`s with fixed messages that never repeat what the user typed.

### 5.2 Session cache

`SessionCache` keeps the latest list built from `session.list` per host, so the session list opens
instantly and refreshes when the connection is open. It caches only list rows, never transcripts. It shares
the hosts document's queue: a list stored for a host that is gone, even one that arrives while the
host is being removed, is refused, so no cache entry outlives its host.

### 5.3 After a restart

Nothing about the live connection is persisted. The app builds `HostSession`s from
`HostRepository`, connects, and each open screen loads its state fresh: `session.list`, and for an
open session `session.resume`, which re-attaches it and returns its transcript (design 0001 §6.4).
Replay cursors start empty.

## 6. AppApi: what the UI asks of the trusted runtime

```ts
export interface AppApi {
  hosts: Pick<HostRepository, 'list' | 'onChange' | 'add' | 'update' | 'remove' | 'markUsed'>
  sessions: { cached(hostId: HostId): Promise<SessionListDocument | undefined>
              store(hostId: HostId, list: SessionListDocument): Promise<void> }
  host(hostId: HostId): HostApi                // design 0001 §5.1
  onAuthState(handler: (hostId: HostId, state: AuthState) => void): () => void   // design 0001 §4.5
  secretsPersist(): Promise<boolean>           // false: secrets last only until the app quits (§4.2)
  reset(): Promise<void>                       // §3: deletes every document and secret
}
```

`createAppApi` builds it from the `DocumentStore`, the `IndexedSecretStore` and the platform's
`HostSession` adapters. `host(id)` serves one `HostSession` per host, built on first use from
`config()`. After an `update` that keeps the URL, the session is rebuilt from the new configuration
once no call is under way on it: two sessions for one host would each hold their own view of the
stored `AuthSession`, so a sign-in that finishes on the old one would be lost. `onAuthState`
reports the changes of every session it has built, which is every session that can change state.
`secretsPersist()` is the platform's answer, and a required option of `createAppApi`:
desktop passes `false` under Linux's `basic_text` backend, and the hosts screen then says that
sign-in and header values will not survive a restart until a keyring is available.

`reset()` signs out every live session, deletes every key of every host in the secret index and in
the hosts document (when it can be read), then the index, and only then calls
`DocumentStore.reset()`. It needs neither a readable install document nor a readable index, so it
works in exactly the states that offer it (§3); the next start is a fresh install.

On desktop it crosses IPC with design 0001 §7's bridge, through `serveAppApi` in main and
`createAppApiProxy` in the renderer (`@xolo/data/ipc`). `onChange` and `onAuthState` become events
main sends to the renderer. `HostDraft`'s header values cross once, from the add-host form to main,
and are not kept in renderer state after the call returns. Main checks every call's arguments and
passes on only `HostDraft`'s own fields. A failure crosses as its `DataError` kind alone; any other
failure in main as `storage`, and a failed or malformed exchange as `ipc`. A `host` call that fails
with a `DataError` answers in that same shape, with `origin: 'data'` keeping its kind apart from a
`HermesErrorDetail`; a `HermesError` crosses as its `HermesErrorDetail`.

## 7. The first app

### 7.1 Platforms and builds

- **Mobile:** Expo dev builds, not Expo Go, because the loopback receiver is a native module of our
  own (design 0001 §3.6). One app for iPhone, iPad and Android.
- **Desktop:** the same app built with react-native-web, loaded from `app://xolo` in a sandboxed,
  context-isolated `BrowserWindow`, with design 0001's trusted half in main. One window in Phase 0.
- Navigation: Expo Router, which runs in both builds.
- The platform is read from React Native's `Platform` and from the desktop preload, never from a user
  agent: iPadOS's WebView reports a Mac (ADR 0005, Spike results item 5).

### 7.2 Platform adapters

| Adapter | Mobile | Desktop |
|---|---|---|
| `HttpTransport` | `expo/fetch` | `net.request` in main; redirects return status/headers with an empty body (design 0001 §7.1) |
| `SecretStore` | `expo-secure-store` (§4.1) | `safeStorage` in main (§4.2) |
| `LoopbackReceiver` | our Expo module: `ServerSocket` (Kotlin), `NWListener` (Swift); Android holds a `shortService` foreground service while it waits | `node:http` in main |
| `BrowserLauncher` | `expo-web-browser` (Custom Tab, `SFSafariViewController`) | `shell.openExternal` |
| `Random` | `expo-crypto` | `node:crypto` in main |
| `SocketOpener` | React Native's `WebSocket(url, protocols, { headers })` | `new WebSocket(url, protocols)`, headers added by main |
| `DocumentStore` | `expo-sqlite/kv-store` | JSON file in main (§3) |

`expo/fetch`, not React Native's global `fetch`: the global one is the XHR polyfill, which cannot
set `redirect: 'manual'`, so the native layer would follow a 3xx and could carry the host's custom
headers to another origin. `expo/fetch` passes the redirect mode to OkHttp and NSURLSession.

### 7.3 State

Screens read stores and never hold secrets. A store is a small object with `getState`, `subscribe`
and actions, read in components through `useSyncExternalStore`; no state library in Phase 0 (§10).
One store per concern: hosts, auth state per host, connection state per host, the session list, the
open session's transcript.

### 7.4 Transport security config

The platforms are configured to allow cleartext and rely on design 0001 §3.2 as the only gate:
Android's network security config permits cleartext (an Android release build refuses it otherwise,
as the spike found), and iOS sets `NSAllowsArbitraryLoads`. The ATS usage note, for App Review: a
host may be a plain-HTTP address on a LAN or the tailnet, and the client's cleartext check is what
decides whether a request may go there. Desktop has no such layer. This holds only while every
connection goes through `@xolo/hermes-client`: that is a rule in `AGENTS.md`.

### 7.5 Connection lifecycle

- **Mobile:** the open host's `GatewayConnection` runs while the app is active (`AppState`). On
  `background` it stops after 30 s, so a sign-in in the browser or a quick app switch does not drop
  the stream; iOS may suspend the app sooner, which the next `wake()` repairs. On `active` and when
  `expo-network` reports the network back, the app calls `wake()` (design 0001 §6.5). `stop()` is
  final, so on returning to `active` after the 30 s stop the store builds a new `GatewayConnection`.
  Its first open emits no resync, so the store reloads the open session itself with
  `session.resume`.
  React Native on Android pauses JS timers while the app is in the background
  (`JavaTimerManager.onHostPause`), so the 30 s timer cannot fire there and the socket stays open
  until the app returns, as when iOS suspends it. The return therefore also checks the clock: after
  30 s or more away it stops and rebuilds the connection, whether or not the timer ran.
- **Desktop:** the connection runs while the app runs. `powerMonitor`'s `resume` (main, forwarded)
  and the renderer's `online` and `visibilitychange` call `wake()`.
- On `signedOut` or `expired` from `AppApi.onAuthState`, the app closes the host's connection at
  once and holds its replacement in `signInRequired` until the host signs in again.
- Background work and notifications are Phase 3.

### 7.6 Screens

The same plain components run on every platform. At 768 dp and wider, the sessions list sits
beside the open session or a “Pick a session” placeholder. Narrower windows stack the screens.
Hosts has its own route at every width.

| Screen | Does |
|---|---|
| Hosts | Lists hosts; add, remove; tap to open |
| Add host | URL, optional display name, custom headers, cleartext opt-in (offered only when the URL qualifies). The URL field uses the URL keyboard with autocorrect off: Samsung Keyboard rewrote host names otherwise (ADR 0005, Spike results item 2) |
| Sign in | Shows one browser sign-in button per provider and "Paste a session token". While this host has a browser sign-in in progress, shows "Cancel" and disables sign-in. On another host, identifies which host has a browser sign-in in progress and disables browser sign-in. |
| Sessions | Shows the cached list first. On open and on pull, calls `session.list` for the host. When the gateway reports `scope: "live"`, also requests `scope: "stored"` and includes saved rows in the same list. Offers a new session button. |
| Session | The transcript as plain text, the reply streaming in (`message.start`, `message.delta`, `message.complete`), a composer that calls `prompt.submit`; the connection state in a banner |

The session screen draws what the gateway sends. On `onResync` and after a `session.replay_gap` it
repaints from `session.resume`'s transcript (design 0001 §6.4) rather than patching.

The transcript is a component of its own with a narrow interface (messages in, nothing out), so
Phase 1 can replace its body with the Expo DOM component the spike proved for rich content (ADR 0005,
Spike results item 5) without touching the screen.

### 7.7 Server requests in Phase 0

Approval and clarify requests are declined with a visible notice in the transcript ("Xolo can't
answer approvals yet; answer from another client"). The vendored channel answers every request. The
real UI is Phase 1.

At the pin a canonical host sends pending prompts as `approval.request` and `clarify.request`
events, and lists the ones still open in `session.resume`'s `prompts`. The app answers
`approval.respond` with `choice: 'deny'` and `clarify.respond` with an empty answer, which the host
reads as a skip (`gateway/session_pending_controls.py`). An older host's `approval` and `clarify`
server requests are answered `deny` and `cancelled`. Each prompt is declined, and noticed, once.

## 8. Security and privacy

- Secrets live in the `SecretStore` only (§4); documents hold none.
- Screens and stores see `HostSummary` and `Identity`, never header values or `AuthSession`.
- On desktop, main owns stored credentials and injects custom headers. The socket opener uses the
  ticket or, for the deployment-token fallback, the prepared URL (design 0001 §5.3, §7, §8).
- No secret in logs, crash reports or rendered error text; design 0001's `Secret` is used end to end.
- The session-token and header-value fields use secure text entry and are cleared from component
  state as soon as the value is handed to `AppApi`.
- Android backup rules exclude the secure store. iOS items use the "this device only" class (§4.1).

## 9. Testing

| Part | How |
|---|---|
| `HostRepository`, `SessionCache`, schema handling | Vitest with an in-memory `DocumentStore` and `SecretStore`: add, update, remove order; `unreadable` and `newer` documents are never overwritten and never trigger the cleanup; the first-launch cleanup deletes every key of every indexed host; adding a 33rd host or a 9th header is refused |
| Key index | With a store that can fail any single write: after any failure, every stored key belongs to a host in `xolo.hosts`; concurrent writes for different hosts never drop an index entry |
| Desktop `DocumentStore` and `SecretStore` | Node tests on a temporary directory: atomic writes, the write queue, a fake `safeStorage` including the `basic_text` case |
| Mobile `SecretStore` options | Unit test that every call passes the `keychainAccessible` value of §4.1 |
| `AppApi` over IPC | The in-memory `invoke` of design 0001 §9; checks that stored credentials and custom header values stay in main, with the socket preparation exceptions described in §11 |
| Stores and screens | Vitest with fake `AppApi` and `GatewayConnection`, fake timers; React Native Testing Library for screen logic |
| Native module | Its platform unit tests where cheap; sign-in checked on devices |
| The whole app | Manual Phase 0 exit checks against Hermes Agent at the pin. Platform results and the pending Linux checks are recorded in §11. |

## 10. Alternatives considered

- **AsyncStorage for documents.** Works, but Phase 1's transcript cache wants SQLite, and two stores
  are worse than one.
- **SQLite tables from the start.** Queries and migrations for three small lists; the key-value
  store on the same SQLite database is enough until there is something to query.
- **SQLite on desktop too** (`better-sqlite3`). A native module to rebuild for every Electron
  version and platform, for data a JSON file holds. Revisit with the transcript cache.
- **The host list in the renderer** (`localStorage`). Splits host data between two processes while
  its secrets stay in main.
- **A state library** (Zustand, Redux). `useSyncExternalStore` and small stores cover Phase 0;
  revisit at the start of Phase 1.
- **Biometric-protected secrets.** Would block background reconnects; an opt-in app lock can come
  later.

## 11. Answered question, closing notes and task map

- `expo-sqlite/kv-store` in the react-native-web build: it builds once Metro lists `wasm` as an
  asset extension (`apps/app/metro.config.js`). The test export that imported SQLite carried a
  Web Worker and the 641 KB `wa-sqlite.wasm`. Only the synchronous API needs `SharedArrayBuffer`.
  Desktop uses its own `DocumentStore` in Electron main (§3). Under Node the SQLite module is a
  stub, so tests use the in-memory store. [Mobile adapter verification, archive #72](https://github.com/AzaelCC/xolo-archive/pull/72)

### Closing notes

- **§3–§4.3 Startup and secret access.** Schema migrations run in memory and leave the stored bytes
  untouched. The indexed secret store serialises reads as well as writes, including across wrappers
  around the same backend. On mobile and desktop the store first checks `install` on secret
  access. Hosts reads its own document independently, so a protected install record alone does
  not bring up the reset screen. [Document and index implementation, archive #64](https://github.com/AzaelCC/xolo-archive/pull/64)
  · [Startup recovery follow-up, archive #110](https://github.com/AzaelCC/xolo-archive/issues/110)
- **§3, §6 Reset on desktop.** An unreadable `data.json` prevents ordinary writes and per-key
  deletion. Confirmed reset clears secrets for identifiable hosts first, then replaces the whole
  document file atomically. An unreadable `secrets.json` is cleared on read, while a single
  undecryptable value is removed on its own. [Desktop stores, archive #69](https://github.com/AzaelCC/xolo-archive/pull/69)
- **§4.1, §8 Android backups.** Expo leaves Android's app-wide backup flag enabled. Its
  backup and data-extraction rules exclude the SecureStore preferences used for credentials.
  [Generated platform settings, archive #72](https://github.com/AzaelCC/xolo-archive/pull/72)
- **§5.1, §6 Host changes.** Changing the base URL signs the host out. For a same-URL edit,
  `AppApi` waits for active calls to finish before replacing the host session. Updates replace
  all custom header values. A missing value fails with `missingSecret` on mobile and across IPC.
  The first app can add or remove a host. Re-entering a lost value for an existing host still
  needs a UI. [Repository, archive #76](https://github.com/AzaelCC/xolo-archive/pull/76)
  · [IPC errors, archive #87](https://github.com/AzaelCC/xolo-archive/pull/87) · [Header recovery, archive #111](https://github.com/AzaelCC/xolo-archive/issues/111)
- **§6, §7.2 Socket credentials and redirects.** The socket opener receives a ticket or the
  prepared token URL, and on mobile it also receives the host's upgrade headers. Desktop main
  registers headers for one matching upgrade from the app window. Registrations expire after
  10 s, and different header sets for the same endpoint take turns. Mobile uses `expo/fetch` in
  manual redirect mode. Desktop uses `net.request` because the pinned Electron's `net.fetch`
  rejects manual redirects. [Mobile transport, archive #72](https://github.com/AzaelCC/xolo-archive/pull/72)
  · [Desktop transport, archive #69](https://github.com/AzaelCC/xolo-archive/pull/69) · [IPC bridge, archive #82](https://github.com/AzaelCC/xolo-archive/pull/82)
- **§7.6 Browser sign-in.** A pending browser flow reserves the shared receiver. The active host
  can cancel it and retry after cleanup. Other hosts identify the pending flow and can still
  sign in with a pasted token. [Sign-in screens, archive #86](https://github.com/AzaelCC/xolo-archive/pull/86)
  · [Cancellation, archive #94](https://github.com/AzaelCC/xolo-archive/pull/94)
- **§7.5 Connection lifetime.** The last screen or layout to release a host closes its connection.
  If mobile timers pause in the background, the 30 s check runs on return. The app replaces a
  stopped connection and reloads the open session when its replacement connects. Sign-out and
  expiry also close the socket immediately and hold the replacement for the next sign-in.
  [Lifecycle, archive #93](https://github.com/AzaelCC/xolo-archive/pull/93) · [Android background follow-up, archive #100](https://github.com/AzaelCC/xolo-archive/issues/100)
  · [Sign-out and expiry, archive #102](https://github.com/AzaelCC/xolo-archive/pull/102)
- **§5.2, §7.6 Saved sessions and layout.** The pinned gateway's live list omits saved
  conversations after a restart. If the response declares live scope, the app also fetches stored
  rows, gives live rows precedence for duplicate IDs, and caches the 50 most recently active.
  An unscoped response takes one request. If the cache cannot be read or refreshed, the app can
  still display the host's answer. At 768 dp the list becomes a sidebar and shares the
  transcript's connection. Hosts stays on its own route. [Saved sessions, archive #105](https://github.com/AzaelCC/xolo-archive/pull/105)
  · [Wide layout, archive #107](https://github.com/AzaelCC/xolo-archive/pull/107)
- **§7.6–§7.7 Transcript recovery and prompts.** The store resumes by stored ID and subscribes
  to events for the returned runtime ID. It buffers events during resume, uses the snapshot's
  sequence to skip duplicates, and keeps the partial reply if the turn is still running.
  Canonical approval and clarification prompts can arrive as events or in the snapshot. Both
  paths use the same decline handler. Older hosts receive replies to server requests (§7.7).
  If another client posted first while this app was offline, a submitted prompt can appear both
  as a stored row and as failed. Matching more loosely could discard a distinct prompt with the
  same text. [Session store and review, archive #93](https://github.com/AzaelCC/xolo-archive/pull/93#issuecomment-7531561795)
- **§9 Verification.** The device checks passed on iPad Air, Galaxy S23+, macOS and Windows 11.
  The maintainer counted a mid-reply TCP interruption for desktop recovery and accepted the
  pending Linux runs, including the keyring-free case, as non-blocking. Android's loopback
  service and timeout were exercised on an Android 16 phone. The maintainer waived the Android
  14 run. The Swift receiver has device sign-in coverage on iPad and no separate unit-test target.
  [Device sign-off, archive #50](https://github.com/AzaelCC/xolo-archive/issues/50#issuecomment-7534162433)
  · [Windows results, archive #50](https://github.com/AzaelCC/xolo-archive/issues/50#issuecomment-7535509228)
  · [Android receiver verification, archive #73](https://github.com/AzaelCC/xolo-archive/issues/73#issuecomment-7538837272)

### Task map

Tasks were sliced from this design in [archive #29](https://github.com/AzaelCC/xolo-archive/issues/29). The
issues carry the order (blocked-by links) and the scope of each.

| Section | Issue |
|---|---|
| §3 documents, §4 secrets (index, cleanup, write queue) | [archive #42](https://github.com/AzaelCC/xolo-archive/issues/42) |
| §5 repositories and cache, §6 `AppApi` | [archive #43](https://github.com/AzaelCC/xolo-archive/issues/43) |
| §7.2 the loopback receiver module (mobile) | [archive #44](https://github.com/AzaelCC/xolo-archive/issues/44) |
| §4.1, §7.2, §7.4 the other mobile adapters and platform settings | [archive #45](https://github.com/AzaelCC/xolo-archive/issues/45) |
| §4.2, §7.2 the desktop adapters | [archive #46](https://github.com/AzaelCC/xolo-archive/issues/46) |
| §6, §7.5 over IPC on desktop | [archive #47](https://github.com/AzaelCC/xolo-archive/issues/47) |
| §7.1, §7.3, §7.6 (hosts, sign-in), §8 | [archive #48](https://github.com/AzaelCC/xolo-archive/issues/48) |
| §7.5, §7.6 (sessions, session), §7.7 | [archive #49](https://github.com/AzaelCC/xolo-archive/issues/49) |
| §9 the whole app: Phase 0 exit criteria on every platform | [archive #50](https://github.com/AzaelCC/xolo-archive/issues/50) |
| Wrap-up: mark Implemented, reconcile `ARCHITECTURE.md` | [archive #12](https://github.com/AzaelCC/xolo-archive/issues/12) |
