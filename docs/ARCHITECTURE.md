# Xolo architecture

Xolo is a client for [Hermes Agent](https://github.com/NousResearch/hermes-agent) on iPhone, iPad,
Android, Windows, macOS and Linux. This document describes the system as decided and what of it is
built, and the principles it rests on. Individual decisions and their reasons are ADRs in
[adr/](adr/); how each feature is built is in [design/](design/); where the project is going is in
[ROADMAP.md](ROADMAP.md). Update this file in the same PR as the code that changes what it
describes.

**Built so far:** the pnpm workspace and CI, the vendored Hermes Agent client, `@xolo/hermes-client`
(connect, sign in and stay connected), the first app screens for adding and removing hosts and
signing in, and the sessions and session screens with the connection lifecycle. Until a part is
built, its section describes the design and says so.

In this document "Hermes Agent", or "the host", is the server. "The Hermes engine" is React Native's
JavaScript engine, which shares the name.

## Goals

- **A solid foundation first.** The protocol, the connection and the data model have to be right
  before features pile on. A feature ships when it is done well, not when another client has it.
- **Our own product.** The Conduit clients and Hermes Desktop are references for behaviour. Xolo
  does not chase their feature list, and builds what makes sense on each platform.
- **Depend on Hermes Agent, and only on Hermes Agent.** Third-party plugins and relays can change
  under us, so Xolo uses none of them ([ADR 0002](adr/0002-depend-on-hermes-only.md)).
- **One codebase.** A feature is built once, in TypeScript. Per-platform code exists only where a
  platform is different, and stays thin ([ADR 0005](adr/0005-one-typescript-app-expo-and-electron.md)).

## What Xolo depends on

| Dependency | How we use it | How we stay safe from changes |
|---|---|---|
| Hermes Agent's gateway (WebSocket `/api/ws`, JSON-RPC) | Everything: sessions, chat, approvals, events | Hermes Agent's own TypeScript client files, vendored unchanged at a pinned commit ([ADR 0006](adr/0006-vendor-hermes-typescript.md)) |
| Hermes Agent's HTTP API (sign-in, ticket minting, uploads) | Auth and files | Covered by the live test suite against a real Hermes Agent |
| Hermes Agent's plugin API (`ctx.register_hook`, …) | Only our own plugin (`plugin/`) | Published API only, never core internals |
| Expo and React Native (mobile), react-native-web and Electron (desktop) | The app on every platform | Pinned versions; Expo packages move with the Expo SDK |

Not supported: the deprecated standalone `hermes dashboard` server. Xolo talks to the gateway's
built-in web app only.

Not used, by decision: kaishi00's Conduit notifier plugin, its push relay (`push.milim.dev`), its
route namespace, tool names, `conduit://` URL scheme and branding. Their code is MIT; anything we
borrow is borrowed deliberately and credited in `NOTICE`.

## Rule: Hermes Agent core first, plugin for the gaps

If Hermes Agent's core can do it, Xolo uses core. The plugin exists only for what core cannot do:
push notifications first; voice providers, calls, cards and artifacts may follow (ADR 0005). Its
HTTP routes are described in OpenAPI under `spec/`, and the client's types come from that spec.

## Repository layout

```
apps/        the app: apps/app (Expo, every screen) and apps/desktop (Electron)
packages/    platform-free TypeScript: the vendored Hermes Agent files, hermes-client, data
plugin/      Xolo's Hermes Agent plugin (Python), from Phase 2
relay/       Xolo's push relay, from Phase 2
spec/        contracts: hermes/ (the pin) and our own OpenAPI specs
scripts/     repo tooling
docs/        roadmap, workflow, architecture, PRDs, designs, ADRs
```

## The app on each platform

Decided in [ADR 0005](adr/0005-one-typescript-app-expo-and-electron.md) and proven by spike
[#22](https://github.com/AzaelCC/xolo-archive/issues/22). Expo Router serves the Hosts, Add host and Sign in
screens on both builds, with stores for the host list and per-host auth state. The Sessions and
Session screens are built too, with stores for each host's `GatewayConnection` and its state, the
session list and the open transcript, which resumes the session after every reconnect. The list
shows cached rows first, then merges the canonical gateway's live and stored `session.list` rows
by session ID, so saved conversations remain visible after a restart. At 768 dp and wider,
the host’s sessions list stays beside the open transcript and both share the host’s connection.
The host’s sessions layout holds that connection while resizing across the breakpoint.
On narrower windows the sessions list and transcript use stacked navigation (design 0002 §7.6).
The connection runs while the app is active and stops 30 s after it goes to the background on
mobile; on desktop it runs while the app runs (design 0002 §7.5). Mobile builds its
`AppApi` in-process with the Expo adapters. The Electron shell serves the same screens from
`app://xolo` to a sandboxed window with a strict Content-Security-Policy.

| Platform | How it runs |
|---|---|
| iPhone, iPad, Android | An Expo React Native app on the Hermes engine, as Expo dev builds (not Expo Go: sign-in needs a native module of our own) |
| Windows, macOS, Linux | The same app built with react-native-web, loaded from `app://xolo` in Electron |

Each runtime has two halves:

- The **UI runtime** holds the screens and stores. It sees state, never secrets.
- The **trusted runtime** holds host configuration, HTTP, sign-in, secrets and the stored documents.

On mobile both halves run in the app's one JavaScript runtime. On desktop they are two processes:
the trusted half runs in Electron's main process and the UI in a sandboxed renderer, joined by one
IPC bridge in the preload script. This split is forced, not chosen: Hermes Agent's CORS refuses the
renderer's HTTP calls to a remote host, and Chromium's `WebSocket` cannot set headers. Hermes
Desktop is built the same way. The gateway socket stays in the renderer; main adds the host's custom
headers to its upgrade request.

On desktop, main builds the `AppApi` and serves it, with every host's `HostApi`, on one IPC
channel, answering only the top frame of the app's own window. The preload exposes
`window.xoloDesktop`: `invoke`, the host-change, auth-state and resume-from-sleep events, and the
platform, and nothing else. The renderer rebuilds an `AppApi` from it with `@xolo/data/ipc`.
Socket headers registered by `socketPrep` are used once, by the next upgrade from the app's window
to exactly that socket endpoint; hosts that share a base URL take turns, so each dial gets its own
host's headers (design 0001 §7.3).

Desktop main also provides `net.request` without following redirects (redirect bodies are empty), `node:crypto` randomness and hashing,
`shell.openExternal`, and a `node:http` loopback receiver bound only to `127.0.0.1`. The receiver
caps requests at 8 KiB, closes idle connections after 10 s, answers requests with the sign-in page
and delivers only GET targets to the sign-in flow. `createDesktopAdapters` composes these adapters
for the trusted runtime after Electron is ready.

Native code (Swift, Kotlin) is thin and sits in Expo modules behind TypeScript interfaces. The spike
needed two: the loopback receiver for sign-in, with a foreground service on Android, and the
speakerphone switch for calls. Desktop's native needs are met by Electron's main process.
Built: the loopback receiver, in `apps/app/modules/loopback-receiver`. Its Kotlin and Swift servers
keep the HTTP handling apart from Expo, so the Kotlin one runs in JVM unit tests.

## Packages

`@xolo/hermes-vendored` and `@xolo/hermes-client` are built. `@xolo/hermes-client` has one entry
point per runtime, so a runtime imports only what belongs in it:

| Entry point | Runs in | Holds |
|---|---|---|
| `/host` | The trusted runtime | `HostSession`, which implements `HostApi`; `Credentials`; `Secret`; the cleartext gate; the adapter interfaces |
| `/gateway` | The UI runtime | `GatewayConnection`, `DialEnd`, the `HostApi` type and the vendored event types |
| `/ipc` | Desktop main and renderer | `serveHostApi` and `createHostApiProxy` |
| `/testing` | Tests | `FakeTransport`, `MemorySecretStore`, `FakeGateway`, `FakeHostApi` |

Every failure is a `HermesError` whose `detail` is plain JSON, so it crosses IPC as is.

`@xolo/data` documents, schema handling and indexed secret storage are built (design 0002 §3–§4).
`HostRepository`, `SessionCache` and `AppApi` are built (design 0002 §5–§6), and so is `AppApi` over IPC. Dependencies point downward only, and packages are platform-free: what a platform
provides comes in through adapter interfaces the apps implement. Lint enforces both for
`packages/`.

| Package | Job | Design |
|---|---|---|
| `@xolo/hermes-vendored` | Hermes Agent's `gateway-contract.generated.ts`, `json-rpc-channel.ts`, `json-rpc-gateway.ts` and `gateway-events.ts`, unchanged, with Hermes Agent's tests for them | [ADR 0006](adr/0006-vendor-hermes-typescript.md) |
| `@xolo/hermes-client` | Host configuration, the cleartext gate, sign-in, credentials, ticket minting, `GatewayConnection` (reconnect and resync), the desktop IPC split | [0001](design/0001-hermes-client.md) |
| `@xolo/data` | Stored documents (hosts, session cache), the secret key index, `HostRepository`, `SessionCache`, `AppApi` | [0002 §3–§6](design/0002-device-data-and-first-app.md) |
| `@xolo/app` | Every screen and store; the mobile adapters and native modules | [0002 §7](design/0002-device-data-and-first-app.md#7-the-first-app) |
| `@xolo/desktop` | Electron main and preload; the desktop adapters | [0001 §7](design/0001-hermes-client.md#7-desktop-two-processes), [0002 §7.2](design/0002-device-data-and-first-app.md#72-platform-adapters) |

`@xolo/app` and `@xolo/desktop` → `@xolo/data` → `@xolo/hermes-client` → `@xolo/hermes-vendored`.

## Principles

- **All traffic to a host goes through `@xolo/hermes-client`.** The platforms are configured to
  allow plain HTTP, and the client's check is the only gate. It allows cleartext only for Tailscale
  (`100.64.0.0/10`, `*.ts.net`) and private LAN addresses, when the user opts in per host.
- **The UI never sees secrets.** Passwords, session tokens, tickets and secret header values live in
  the trusted runtime, wrapped in `Secret`. Screens and stores get state, not credentials.
- **Draw what the backend sends.** The transcript is a projection of the event stream. The client
  does not invent state the gateway did not report; optimistic UI is marked as such and reconciled.
- **The host is the source of truth after a reconnect.** The vendored client replays missed events
  by sequence number. After every reconnect the client also calls `session.resume` and repaints from
  its transcript, because a socket that dropped for longer than the host's grace window loses its
  session runtime, and replay alone cannot recover that.

## The protocol layer

Decision: [ADR 0006](adr/0006-vendor-hermes-typescript.md). The vendored package and the re-pin
script are built; our code that reads frames is not.

- Hermes Agent keeps the gateway contract's TypeScript types, generated from its Pydantic models,
  and its JSON-RPC channel and gateway client, in `apps/shared/src`. We copy those four files
  unchanged at the commit pinned in `spec/hermes/contract.properties` and run Hermes Agent's tests
  for them in our CI.
- Re-pinning is done only with `pnpm hermes:repin`, which fails if the files import anything
  outside the vendored set. CI's `pnpm hermes:verify` fails if the copy differs from the pin.
- The channel gives request ids, timeouts, cancellation, server-to-client requests that are always
  answered (Hermes Agent would block on an unanswered one for up to an hour), the
  `client.capabilities` handshake and the `gateway.ping` heartbeat. The gateway client replays
  missed events by sequence number after a reconnect, but never decides when to reconnect:
  `GatewayConnection` does (below).
- Types are compile-time only. Our code that reads frames ignores unknown fields, tolerates unknown
  enum values, and reports an event it cannot read instead of dropping the connection.

## Connections and sign-in

Built in `@xolo/hermes-client`, to [design 0001](design/0001-hermes-client.md), which is
Implemented; its closing notes (§11) list where the code differs from the design.

- Several hosts per install from day one in the data model, even if the first UI shows one.
- **Requests.** One `HostSession` per host, in the trusted runtime, builds every request: the base
  URL with its prefix, a path held to a rule that keeps it on that host, the host's custom headers
  minus the ones Hermes Agent manages, and the bearer. The cleartext gate runs first. Each request
  has one 45 s deadline, and no transport follows a redirect.
- **Sign-in:** every interactive provider (password and OIDC alike) through the browser, with PKCE
  and a loopback redirect; the app never shows a password field. Otherwise, a pasted session token
  ([ADR 0004](adr/0004-native-sign-in-with-loopback-redirect.md)). One sign-in runs at a time, and
  signing in again requires signing out first. Cancel stops a pending browser sign-in and frees the
  shared loopback receiver for another attempt.
- **Credentials.** The session is stored under `hermes.auth.<hostId>` in the platform's secret
  store. `Credentials` alone hands out the bearer: it refreshes a browser sign-in within 60 s of
  expiry, with one refresh shared by every caller, and retries a 401 once after refreshing. Screens
  see `AuthState` and `Identity`, never a token. Sign-out is local.
- **Tickets for the socket:** a fresh one before every dial, never cached. The web app's ticket
  where the host mints one, `/api/auth/ws-ticket` where it does not (a host running `gateway run`).
  A pasted session token that neither mints for goes in the socket URL instead, the one place a
  token reaches the UI runtime. A ticket rides in `Sec-WebSocket-Protocol`, never in the URL.
- **Staying connected.** One `GatewayConnection` per host, in the UI runtime, owns one vendored
  gateway client for the host's lifetime, so replay cursors survive reconnects. It dials with
  full-jitter backoff from 300 ms to 15 s, starting over after a socket stayed open for 5 s. After
  a refused ticket or upgrade it checks the auth state, and stops in `signInRequired` once the
  sign-in is gone. Calls fail at once with `notConnected` while the socket is down; they are never
  queued.
- **Resync.** The UI tells the connection which sessions are on screen. After every reconnect,
  once the vendored replay for those sessions has settled, `onResync` names them, and their stores
  call `session.resume` and repaint from its transcript. `wake()`, for the app to call on returning
  to the foreground, on resume from sleep or when the network comes back, probes the socket with
  `gateway.ping` (2 s) and replaces it if it does not answer.
- **Sign-out.** The connection does not watch the auth state. The app's connections store hears a
  sign-out or expiry from `AppApi.onAuthState` and closes the host's connection at once, holding a
  replacement in `signInRequired` until the host signs in again (design 0002 §7.5).
- Proxies: custom headers per host, for example Cloudflare Access service tokens.

## On-device data

Designed in [design 0002](design/0002-device-data-and-first-app.md); document and secret-index logic,
the desktop and mobile stores, the host repository, the session cache and `AppApi` are built.

- Hosts and the session-list cache are small versioned JSON documents: in `expo-sqlite`'s key-value
  store on mobile, in one atomically written file in Electron's main process on desktop.
- Secrets: `expo-secure-store` on mobile, never in backups. Electron's `safeStorage` on desktop, in
  main only. Desktop stores serialise changes and atomically replace `data.json` and the encrypted,
  base64-encoded `secrets.json` (mode `0600`) in `userData`. With Linux’s `basic_text` backend, secrets
  stay in memory; the adapter reports that sign-in will not survive a restart.
- A document the app cannot read, or one from a newer version, is never overwritten; the user can
  reset the app instead. Per-key deletion preserves a corrupt desktop container; only the explicit
  `DocumentStore.reset()` operation atomically replaces it without reading it. Secret-file corruption
  is erased and treated as signed out.

## Live voice

Proven in spike #22; not built yet, and not on the roadmap before Phase 3. Hermes Agent's GPT-Live
runs over WebRTC: one call client, with Chromium's WebRTC on desktop and `react-native-webrtc` on
mobile passed in. The client must run the live model's delegations through the gateway, or calls
stall. Each host needs an OpenAI API key, billed per second of call.

## Push (Phase 2)

Not built yet; the shape below is the plan.

- Payloads are end-to-end encrypted with Web Push encryption (RFC 8291). The device gives its
  public key and auth secret to the host over the signed-in connection; nothing in between can read
  them.
- FCM (Android) and APNs (iPhone, iPad) go through our own small relay, which holds the Firebase
  and Apple credentials, registers device tokens, gives each host its own send credential and
  forwards opaque encrypted blobs. APNs needs the Apple Developer Program.
- UnifiedPush goes straight from the host to the user's distributor. No relay.
- Desktop shows notifications from the running app.
- Acting from a notification (approve, deny) wakes the app, which answers the host directly over
  the gateway (`approval.respond`). The relay never carries answers.

## Testing

- Vitest unit tests for everything platform-free: the client, the data layer, stores and
  event-to-transcript logic, with fakes for the adapters and fake timers.
  `@xolo/hermes-client/testing` provides a scripted HTTP transport, an in-memory secret store and
  a scripted gateway behind a fake socket opener. A test scans errors and printed objects for a
  known token, so a leaked secret fails the build.
- Hermes Agent's own tests for the vendored files, unchanged.
- A live suite against a real Hermes Agent, `pnpm test:live`, opt-in by URL and token and never
  part of `pnpm check` or CI. Against `gateway run`'s private listener, at the pin, it signs in with
  a session token, dials, streams a prompt, and recovers a drop longer than the host's orphan grace
  with `session.resume` ([LIVE_TESTS.md](LIVE_TESTS.md)).
- Native modules: their platform unit tests where cheap, and the phase's exit criteria run by hand
  on devices.
- CI runs type-check, lint, unit tests, the web, Android and iOS bundles and the pin check on Linux
  for every push and PR; Windows and macOS on demand. A second Linux job generates the Android
  project from clean and runs the native modules' JVM unit tests. iOS builds run on a macOS runner
  on demand and for release tags.

## Phases

Phases, their exit criteria and their features are in [ROADMAP.md](ROADMAP.md).
