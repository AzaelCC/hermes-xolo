# Xolo architecture

Xolo is an Android client for [Hermes Agent](https://github.com/NousResearch/hermes-agent). This
document describes the system as it is today and the principles it rests on. Individual decisions
and their reasons are ADRs in [adr/](adr/); how each feature is built is in [design/](design/);
where the project is going is in [ROADMAP.md](ROADMAP.md). Update this file in the same PR as the
code that changes what it describes.

## Goals

- **A solid foundation first.** The protocol, the connection and the data model have to be right
  before features pile on. A feature ships when it is done well, not when another client has it.
- **Our own product.** The Hermes iOS and desktop clients (Conduit) were the reference for the
  first port. Xolo does not chase their feature list, and builds what makes sense on Android.
- **Depend on Hermes, and only on Hermes.** Third-party plugins and relays can change under us, so
  Xolo uses none of them ([ADR 0002](adr/0002-depend-on-hermes-only.md)).

## What Xolo depends on

| Dependency | How we use it | How we stay safe from changes |
|---|---|---|
| Hermes gateway (WebSocket `/api/ws`, JSON-RPC) | Everything: sessions, chat, approvals, events | Types generated from Hermes' own OpenRPC contract, pinned to a commit (`spec/hermes/`) |
| Hermes HTTP API (sign-in, ticket minting, uploads) | Auth and files | Covered by the live test suite against a real Hermes |
| Hermes plugin API (`ctx.register_hook`, …) | Only our own plugin (`plugin/`) | Published API only, never core internals |

Not supported: the deprecated standalone `hermes dashboard` server. Xolo talks to the gateway's
built-in web app only.

Not used, by decision: kaishi00's Conduit notifier plugin, its push relay (`push.milim.dev`), its
route namespace, tool names, `conduit://` URL scheme and branding. Their code is MIT; anything we
borrow is borrowed deliberately and credited in `NOTICE`.

## Rule: Hermes core first, plugin for the gaps

If Hermes core can do it, Xolo uses core. The plugin exists only for what core cannot do (today:
push notifications). Its HTTP routes are described in OpenAPI under `spec/` and the Kotlin client is
generated from that, the same way as the gateway contract.

## Repository layout

```
android/   the app (Gradle, Kotlin)
plugin/    Xolo's Hermes plugin (Python), from Phase 2
relay/     Xolo's push relay, from Phase 2
spec/      contracts: hermes/ (vendored, pinned) and our own OpenAPI specs
scripts/   repo tooling (update_hermes_contract.py, …)
docs/      roadmap, workflow, architecture, PRDs, designs, ADRs
```

## Android modules

Dependencies point downward only. Pure Kotlin modules have no Android dependency, so they test fast
on the JVM.

| Module | Kind | Job |
|---|---|---|
| `:codegen` | JVM tool | Turns the OpenRPC contract into Kotlin. Runs at build time only |
| `:protocol` | pure Kotlin | Generated contract types, JSON-RPC channel, event envelope, reconnect backoff. No I/O |
| `:hermes-client` | pure Kotlin | Sign-in, ticket minting, WebSocket transport, replay after reconnect, host capabilities |
| `:data` | Android | Room cache, Keystore-backed secret store, multi-host model |
| `:push` | Android | FCM and UnifiedPush receivers, Web Push decryption (Phase 2) |
| `:feature-*` | Android | One module per screen area (chat, sessions, settings, …) |
| `:app` | Android | Wiring, navigation, theme |

Modules are created when their first real code lands, not before.

## Principles carried over from the desktop client

- **The UI never sees secrets.** Passwords, session tokens and tickets live in `:hermes-client` and
  `:data`; view models get state, not credentials.
- **Draw what the backend sends.** The transcript is a projection of the event stream. The client
  does not invent state the gateway did not report; optimistic UI is marked as such and reconciled.
- **Events are the source of truth after a reconnect.** Missed events are replayed by sequence
  number (`session.events.since`). When the gap cannot be covered (`session.replay_gap`) the client
  takes a fresh snapshot instead of guessing.

## The protocol layer

Decision: [ADR 0003](adr/0003-generate-contract-from-pinned-spec.md).

- Hermes generates `gateway-contract.openrpc.json` from its Pydantic models. We vendor it into
  `spec/hermes/` and pin the commit in `contract.properties`.
- `:codegen` emits a Kotlin `@Serializable` type for every schema plus typed descriptors for every
  method, server request and notification. Unsupported JSON-Schema constructs fail the build, so a
  contract change is handled on purpose, never silently mistyped.
- Forward compatibility: unknown JSON fields are ignored; unknown enum values decode to
  `UNRECOGNIZED`; optional fields carry their contract defaults. An event that fails to decode is
  surfaced as undecodable, never allowed to kill the connection.
- The JSON-RPC channel is a port of Hermes' own `json-rpc-channel.ts` (MIT): request ids, timeouts,
  cancellation, server-to-client requests with guaranteed answers (a request is never left hanging,
  because Hermes would block on it for up to an hour), the `client.capabilities` handshake, and the
  `gateway.ping` heartbeat.

## Connections and sign-in

- Several hosts per install from day one in the data model, even if the first UI shows one.
- Sign-in: every interactive provider (password and OIDC alike) through the browser, with PKCE and
  a loopback redirect; the app never shows a password field. Otherwise, a pasted session token
  ([ADR 0004](adr/0004-native-sign-in-with-loopback-redirect.md)). The client side is designed in
  [design 0001](design/0001-hermes-client.md).
- Transport security: HTTPS everywhere, except cleartext allowed for Tailscale (`100.64.0.0/10`,
  `*.ts.net`) and private LAN addresses, which the user opts into per host.
- Proxies: custom headers per host (for example Cloudflare Access service tokens).

## Push (Phase 2)

- Payloads are end-to-end encrypted with Web Push encryption (RFC 8291). The phone gives its public
  key and auth secret to the host over the signed-in connection; nothing in between can read them.
- FCM goes through our own small relay, which holds the Firebase credentials, registers device
  tokens, gives each host its own send credential and forwards opaque encrypted blobs.
- UnifiedPush goes straight from the host to the user's distributor. No relay.
- Acting from a notification (approve, deny) wakes the app, which answers the host directly over
  the gateway (`approval.respond`). The relay never carries answers.

## Testing

- JVM unit tests for everything pure: contract decoding, the channel, event-to-transcript logic.
- A live suite against a real Hermes (opt-in by URL, like the desktop client's live tests).
- CI runs build, unit tests and lint on every push.

## Phases

Phases, their exit criteria and their features are in [ROADMAP.md](ROADMAP.md).
