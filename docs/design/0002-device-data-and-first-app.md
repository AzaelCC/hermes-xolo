# Design 0002: On-device data and the first end-to-end app

- **Status:** Accepted
- **Feature issue:** [#10](https://github.com/AzaelCC/xolo-archive/issues/10)
- **PRD:** n/a (Phase 0 proves the foundation; Phase 1's PRD shapes the real chat experience)
- **Decisions:** [ADR 0004](../adr/0004-native-sign-in-with-loopback-redirect.md)
- **Builds on:** [design 0001](0001-hermes-client.md)

Sections are numbered so tasks can point at them. Code sketches show the shape other tasks rely on.

## 1. Context and goals

Design 0001 gives us a pure-Kotlin client that needs three things from Android: somewhere safe to
keep credentials (`CredentialStore`), a way to open the browser (`BrowserLauncher`), and network
availability (`NetworkMonitor`). This design provides those, stores hosts and a small session
cache, and wires a deliberately plain app that proves the whole stack on a device.

**Goals.** Several hosts per install in the data model from day one. Secrets protected by the
Android Keystore and never written in plaintext. An app that meets the Phase 0 exit criteria in
[ROADMAP.md](../ROADMAP.md#phase-0-foundation).

**Non-goals.** Visual design, Markdown, attachments, approvals UI, transcript caching (Phase 1).
Dependency-injection frameworks (§10).

## 2. Overview

```
:app ── AppGraph (manual DI) ── view models ── Compose screens
  │        │
  │        ├── HermesHostClient per signed-in host        (:hermes-client, design 0001)
  │        │       ▲ CredentialStore   ▲ BrowserLauncher   ▲ NetworkMonitor
  │        │       │                   │                   │
  │        ├── :data: KeystoreCredentialStore    CustomTabsBrowserLauncher   ConnectivityNetworkMonitor (:app)
  │        └── :data: HostRepository, SessionCache (Room)
```

## 3. The `:data` module

- First Android library module. Add an `xolo.android.library` convention plugin in
  `android/build-logic` with the same Java 17 target, SDK levels (from the catalog) and lint
  settings as the application plugin. Shared settings move into one helper both plugins call.
- Room with KSP; versions in the catalog. Schema export on (`android/data/schemas/`), committed, so
  every migration from version 1 is reviewable.
- Depends on `:hermes-client` for `HostConfig`, `HostId`, `AuthSession` and `CredentialStore`.

## 4. Data model

```
hosts
  id              TEXT  PK         HostId, a random UUID
  display_name    TEXT
  base_url        TEXT             normalised: scheme, host, port, path prefix; no trailing slash
  allow_cleartext INTEGER
  profile         TEXT  NULL
  sign_in_method  TEXT  NULL       BROWSER | SESSION_TOKEN; null until signed in
  created_at      INTEGER          epoch millis
  last_used_at    INTEGER

host_headers                       custom headers; values are secrets (§5)
  host_id  TEXT  FK hosts ON DELETE CASCADE
  name     TEXT
  PK (host_id, name)

sessions                           cache of session.list, per host
  host_id     TEXT  FK hosts ON DELETE CASCADE
  session_id  TEXT
  title       TEXT  NULL
  preview     TEXT  NULL
  updated_at  INTEGER
  PK (host_id, session_id)

secrets                            §5
  host_id     TEXT  FK hosts ON DELETE CASCADE
  name        TEXT             "auth" or "header:<header name>"
  iv          BLOB
  ciphertext  BLOB
  PK (host_id, name)
```

Header values are stored only in `secrets`; `host_headers` records which headers exist. Many custom
headers are credentials (Cloudflare Access service tokens), so we do not try to tell which are.

## 5. Secret store

### 5.1 Encryption

- One AES-256 key in the Android Keystore, alias `xolo.secrets.v1`, purpose encrypt and decrypt,
  GCM, no padding, random IVs enforced, non-exportable. No user-authentication requirement: the app
  must reconnect in the background.
- Each value is encrypted with a fresh 12-byte IV from the Keystore cipher, 128-bit tag, and
  associated data `"<host id>\u0000<name>"`. A ciphertext copied to another host's row or another
  name fails to decrypt.
- `AuthSession` is serialised to JSON and stored as the one secret named `auth`.

### 5.2 Key access is an interface

```kotlin
internal interface SecretKeyProvider { fun key(): SecretKey }
```

The production implementation creates or loads the Keystore key. Robolectric has no
`AndroidKeyStore`, so JVM tests use a software AES key through the same interface; everything
above the key (IVs, associated data, storage, deletion) is tested on the JVM. One instrumented
test checks the Keystore implementation on a device; it is not part of CI.

### 5.3 When decryption fails

A Keystore key can be lost (the user removed the screen lock on some devices, a restore to a new
phone). A value that does not decrypt is deleted and treated as absent: the host shows "signed
out" and the user signs in again. It is never retried in a loop or logged with its contents.

### 5.4 KeystoreCredentialStore

Implements `CredentialStore` from design 0001 §4.4 with the `auth` secret. `clear(host)` deletes
it. Writes for one host are serialised (a `Mutex` per host) so a refresh and a sign-out cannot
interleave.

## 6. Repositories and cache

### 6.1 Hosts

```kotlin
public interface HostRepository {
    public val hosts: Flow<List<HostSummary>>        // id, display name, URL, signed-in flag
    public suspend fun add(draft: HostDraft): HostId  // validates the URL; the cleartext rule is §3.2 of design 0001
    public suspend fun config(id: HostId): HostConfig // with header values decrypted; for :hermes-client only
    public suspend fun update(id: HostId, draft: HostDraft)
    public suspend fun remove(id: HostId)             // deletes the row; cascades to headers, sessions, secrets
    public suspend fun markUsed(id: HostId)
}
```

`HostSummary` carries no secret. `config()` is called only by the code that builds a
`HermesHostClient`.

### 6.2 Session cache

`SessionCache` stores the latest `session.list` answer per host and exposes it as a `Flow`, so the
session list opens instantly and refreshes when the gateway is `Open`. It caches only list rows,
never transcripts.

### 6.3 After process death

Nothing about the live connection is persisted. When the app starts again it builds clients from
`HostRepository`, connects, and each open screen loads its state fresh (`session.list`, and
`session.resume` then `session.history` for an open session). Replay cursors (design 0001 §6.3)
start empty.

## 7. The first app

### 7.1 Wiring

`XoloApplication` creates one `AppGraph`: the shared `OkHttpClient`, the Room database, the
repositories, the platform implementations, and a `HostClients` registry that creates a
`HermesHostClient` per host on first use and closes it when the host is removed. View models get
what they need from `AppGraph` through a small `ViewModelProvider.Factory`. No DI framework in
Phase 0 (§10).

### 7.2 Platform implementations

- **`CustomTabsBrowserLauncher`** (`androidx.browser`): opens the authorize URL in a Custom Tab,
  falling back to any browser when no Custom Tabs provider exists. After the loopback receiver gets
  the callback, the app brings its own task to the front.
- **`ConnectivityNetworkMonitor`**: `ConnectivityManager.registerDefaultNetworkCallback`, reporting
  "available" when the default network has `NET_CAPABILITY_INTERNET` (not requiring
  `VALIDATED`: a Tailscale-only or LAN host is reachable without internet validation).

### 7.3 Network security config

Android's network security config cannot express IP ranges, so it cannot encode the cleartext
policy of design 0001 §3.2. The app's config therefore permits cleartext, and that policy is the
gate. This holds only while every connection goes through `:hermes-client`, so that is a rule in
`AGENTS.md`: no other module opens sockets or HTTP connections to a host.

### 7.4 Connection lifecycle

The current host's `GatewayClient` runs while the app is in the foreground
(`ProcessLifecycleOwner` `STARTED`) and stops 30 seconds after it leaves, so switching to the
browser for sign-in or briefly to another app does not drop the stream. Background work and
notifications are Phase 2.

### 7.5 Screens

Navigation Compose, one activity. All plain Material 3, no custom design.

| Screen | Does |
|---|---|
| Hosts | Lists hosts; add, remove; tap to open |
| Add host | URL, optional display name, custom headers, cleartext opt-in (offered only when the URL qualifies) |
| Sign in | Shows `providers()`: one button per provider (browser sign-in), plus "Paste a session token" |
| Sessions | `session.list` for the host, cached; pull to refresh; new session |
| Session | History as plain text, the reply streaming in (`message.start`, `message.delta`, `message.complete`), a composer that calls `prompt.submit`; connection state in a banner |

The session screen draws what the gateway sends: it renders events, and after a
`session.replay_gap` it reloads history (after `replayBarrier`) rather than patching.

### 7.6 Server requests in Phase 0

Approval and clarify requests are declined with a visible notice in the transcript ("Xolo can't
answer approvals yet; answer from another client"). `JsonRpcChannel` guarantees every request gets
an answer. The real UI is Phase 1.

## 8. Security and privacy

- `android:allowBackup="false"` stays. Keystore keys do not move between devices anyway.
- View models and screens see `HostSummary` and `Identity`, never `HostConfig` header values or
  `AuthSession`.
- No secret in logs, crash messages or `toString()`; `Secret` from design 0001 is used end to end.
- The pasted session token field uses a password input type and is cleared from view-model state
  as soon as it is handed to `:hermes-client`.

## 9. Testing

| Part | How |
|---|---|
| Room DAOs, cascades, migrations | Robolectric JVM tests; schema files checked by `MigrationTestHelper` |
| Secret store | Robolectric with the software `SecretKeyProvider`: round trip, wrong host or name fails, deletion with the host, undecryptable value treated as absent |
| Keystore key | One instrumented test, run by hand on a device; not in CI |
| Platform implementations | Robolectric where it models the API (connectivity callbacks); Custom Tabs checked by hand |
| View models | JVM tests with fake `HermesHostClient` parts and virtual time |
| The whole app | The manual checks in #7 and the Phase 0 exit criteria, on a device against a local Hermes |

## 10. Alternatives considered

- **Jetpack `security-crypto` (EncryptedSharedPreferences).** Deprecated.
- **Tink with a Keystore-wrapped keyset.** Sound, but a large dependency for one AES-GCM key we can
  use directly.
- **DataStore instead of Room for hosts.** Fine for a list of hosts, but the session cache and later
  the transcript cache want queries and migrations; one store is simpler than two.
- **Hilt or Koin.** Worth it once there are several feature modules. In Phase 0 a hand-written
  graph is smaller, faster to build and easy to replace. Revisit at the start of Phase 1.
- **Restricting cleartext in the network security config by domain.** Cannot express
  `100.64.0.0/10` or private ranges; see §7.3.

## 11. Open questions and task map

- Robolectric's support for the Room and SQLite versions we pin: confirmed or worked around in #5.

| Section | Issue |
|---|---|
| §3 module and convention plugin, §4 data model, §5 secret store, §6 repositories and cache | [#5](https://github.com/AzaelCC/xolo-archive/issues/5) |
| §7 the first app, §8 | [#7](https://github.com/AzaelCC/xolo-archive/issues/7) |
| Wrap-up: mark Implemented, reconcile `ARCHITECTURE.md` | [#12](https://github.com/AzaelCC/xolo-archive/issues/12) |
