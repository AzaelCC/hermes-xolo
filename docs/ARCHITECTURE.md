# Xolo architecture

Xolo is a client for [Hermes Agent](https://github.com/NousResearch/hermes-agent) on iPhone, iPad,
Android, Windows, macOS and Linux. This document describes the system as decided and what of it is
built, and the principles it rests on. Individual decisions and their reasons are ADRs in
[adr/](adr/); how each feature is built is in [design/](design/); where the project is going is in
[ROADMAP.md](ROADMAP.md). Update this file in the same PR as the code that changes what it
describes.

**Built so far:** the pnpm workspace and CI, the vendored Hermes Agent client,
`@xolo/hermes-client`, and the first app on mobile and desktop. The app saves hosts and session
lists on device, streams replies and resumes the open conversation after a disconnect. Sections
covering future work say so explicitly. [First-app design](design/0002-device-data-and-first-app.md).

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
live voice providers first (ADR 0008), then push; calls, cards and artifacts may follow (ADR 0005). Its
HTTP routes are described in OpenAPI under `spec/`, and the client's types come from that spec.

## Repository layout

```
apps/        the app: apps/app (Expo, every screen) and apps/desktop (Electron)
packages/    platform-free TypeScript: the vendored Hermes Agent files, hermes-client, data
plugin/      Xolo's Hermes Agent plugin (Python), from Phase 2
relay/       Xolo's push relay, from Phase 3
spec/        contracts: hermes/ (the pin) and our own OpenAPI specs
scripts/     repo tooling
docs/        roadmap, workflow, architecture, PRDs, designs, ADRs
```

## The app on each platform

Expo Router serves the same six screens on mobile and desktop. Hosts lists saved hosts with their
sign-in state, and offers Edit. A signed-in host opens its sessions. Other hosts open Sign in. Add
host and Edit host share one form, prefilled from `HostSummary` when editing; it never shows stored
header values, so a save replaces them all and needs each value entered again. When a stored header
value is gone, Hosts, Sign in and Sessions say so and offer Edit host instead of a generic error.

`apps/app/src/design/` is the design module. `tokens.ts` holds the palette, the colour roles for
light and dark, and the type, space, radius, elevation, motion and layout scales. Motion has the
durations `fast`, `quick`, `base`, `travel` and `slow`; under reduce motion the theme zeroes every
duration except `fast`, which stays for a fade in place (design 0003 §7.5); components ask
`theme.motion.duration(token, 'fade' | 'move')` rather than branching on the setting themselves.
`ThemeProvider` at the root follows the system's colour scheme, font scale and reduce-motion
setting without remounting the screen, and components read it through `useTheme()` and
`useStyles()`. On the web
the provider writes the `--xolo-*` CSS variables and `color-scheme` to the document, and
`desktop.css` draws the focus ring and reduce-motion rules
([design 0003 §5](design/0003-design-language.md#5-styling-approach)). [ADR 0007](adr/0007-styling-approach.md)
decides the approach: `StyleSheet` with the typed theme for screens, and Tailwind on the same
tokens for the DOM transcript. [DESIGN.md](DESIGN.md) holds the rules every screen keeps. A
contrast test checks every role pair of [design 0003 §4.3](design/0003-design-language.md#43-contrast)
in both schemes, and an ESLint rule fails on a colour literal outside `src/design/`.

On Android, `apps/app/modules/font-scale` is a local Expo module (`XoloFontScale`) that listens for
the system font-scale configuration change, so the open screen stays mounted when the text size
changes; `withLiveFontScale` adds `fontScale` to the main activity's `configChanges`. The module
also converts a line height from sp to dp through Android's scaling curve for the composer's height
limits ([design 0003 §5.1](design/0003-design-language.md#51-the-theme)). iOS reads the scale from
`useWindowDimensions().fontScale`, and the transcript sets its root font size from it; desktop
keeps the font scale at 1.

`apps/app/src/design/` also exports the components screens are built from: `Screen`, `Text`,
`Button`, `IconButton`, `TextField`, `SwitchRow`, `ListRow`, `Sidebar`, `Composer`, `Banner`,
`Notice`, `EmptyState`, `ConnectionBar`, `Mark`, `Icon` and `Fret`
([design 0003 §6](design/0003-design-language.md#6-components)). `Icon` draws the line icons and
`Fret` the stepped fret on `react-native-svg`. The mark is the maintainer's drawing traced to
`apps/app/assets/mark.svg`, drawn tinted with the text colour, and `pnpm icons:render` makes the
app icon, launch screen and window icon PNGs from that vector
([design 0003 §3.3](design/0003-design-language.md#33-the-mexica-nod)).

`ActionSheet`, `Menu` and `Dialog` are the overlay components: each draws over an internal `Overlay`
in a platform `ModalLayer`, a native `Modal` on a phone and a portal on the web that makes the rest
of the page `inert`, wraps Tab and gives focus back to the opener. A sheet is a bottom sheet on a
phone and a dialog from 768 dp and on desktop; `Dialog` takes `phoneSheet` to be a bottom sheet on a
phone for a field. A `Menu` opens at its anchor and flips above it when it would leave the screen,
with arrow keys, Home, End, Space, Enter and Escape. What an item does is the screen's; the
component closes and calls `onSelect`
([design 0003 §6.8](design/0003-design-language.md#68-sheet-dialog-and-menu)).

`apps/app/src/demo/` is an in-memory demo host, off unless `EXPO_PUBLIC_XOLO_DEMO=1` is set at
bundle time and reached only from `app/_layout.tsx`. It gives one signed-in host ("Studio Mac"),
120 stored sessions and 8 archived ones, a scripted turn and file fixtures, answering in Hermes
Agent's shapes over an in-memory `AppApi` and gateway with no network and no secrets. It lets
screens be checked without a Hermes Agent; [DESIGN.md › Checking your screen](DESIGN.md#checking-your-screen)
has the commands.

The Electron keyboard walk is `apps/desktop/scripts/keyboard-walk.mjs`
(`pnpm --filter @xolo/desktop keyboard-walk <route>…`). It builds the web renderer on the demo host
and starts Electron with `XOLO_KEYBOARD_WALK` naming the routes. Main's driver opens each route,
attaches the Chrome DevTools Protocol, presses Tab and records every stop's element, accessible
name and focus indicator — the 2 px ring, or a text field's focus edge — against its resting style.
It prints the report and exits non-zero when a route has no stops or a stop has no name or no
indicator. Without the variable main starts the app as usual and the debugger never attaches
([design 0003 §7.4](design/0003-design-language.md#74-keyboard-and-focus-on-desktop),
[§10](design/0003-design-language.md#10-testing)).

Sessions shows cached rows first, then refreshes from the host. If the gateway returns a live
list, the app also requests stored conversations, merges by session ID and caches the latest 50.
Opening a row resumes its transcript. A new session starts with `session.create`. The composer
sends `prompt.submit`, and the transcript shows the reply as it streams.
Approval and clarification prompts are declined with a notice in the open conversation.

The open session's composer keeps its draft in `DraftStore` through
`apps/app/src/state/composer-draft.ts`. It loads the draft when the session opens, writes it
400 ms after the last key and at once when the composer loses focus, the desktop window loses
focus or the app leaves the foreground, and deletes it only when `prompt.submit` accepts the
message. A draft the device refuses stays in memory, and the composer says once why. The
lifecycle's foreground is shared with `LiveStates` through `ForegroundStore`. [Design
0004 §10](design/0004-sessions-and-history.md#10-drafts-r20)

The open session's store holds a `TranscriptState`, built only by the pure functions in
`apps/app/src/transcript/`: `itemsFromHistory` from the host's stored rows, `applyEvent` from the
live events of the shown session, `repaint` from the snapshot after a reconnect, and `replayAfter`
for the events the client replayed around `session.resume` ([design
0005 §4](design/0005-transcript.md#4-building-the-model)). `actions` builds the truncating
`prompt.submit` parameters and the transitions while a retry or edit waits for the host, with
`repaint` keeping that in-flight rewrite across a resync ([design
0005 §7](design/0005-transcript.md#7-message-actions-r37-r38)).

One Expo DOM component draws the transcript in a mobile WebView and inline in Electron. A frame
batcher subscribes to the session store and sends changed items to the virtual list. The DOM
component requests a reset through `TranscriptHost` when a batch is missing. The WebView's
navigation policy allows only its own document. [Design 0005 §5](design/0005-transcript.md#5-the-dom-boundary)

A session page is never empty. While the session loads, and until the document calls
`TranscriptHost.firstPaint`, placeholder rows cover the end of the transcript's column and then fade
out. The transcript is mounted as soon as the session loads, empty or not, so an empty session's
first message has a drawn document to land in.

Reply text is drawn by streamdown with KaTeX math, whose fonts a PostCSS plugin writes into the
stylesheet. The parse of a completed text part is kept, so a row the list drew before is not parsed
again. Only `http:`, `https:` and `mailto:` URLs are links (`@xolo/data/links`): the DOM component,
`TranscriptHost.openLink` and, on desktop, Electron's main each check the scheme ([design
0005 §6.2, §6.6](design/0005-transcript.md#62-reply-text-r22-r24)).

A reply's code block names its language, has a Copy button that goes through `TranscriptHost.copy`,
and is highlighted by `@streamdown/code` (Shiki). The package asks for every grammar Shiki has, so
Metro and Vitest give it `transcript/dom/shiki-languages.ts` in place of `shiki`: the languages of
design 0005 §6.3 and no others, and the Metro build fails if the full set gets back in. The
highlighter is one chunk, loaded after a code block has painted; until then, and for another
language, the code is plain ([design 0005 §6.3](design/0005-transcript.md#63-code-r23)).

Every route is a page of `PageStack` (`apps/app/src/navigation/`), used by the root layout and,
inside it, by the sessions layout. It is one navigator at every width, so a rotation across 768 dp
keeps what is open; a wide window and the desktop only switch pages without motion
([design 0003 §4.8](design/0003-design-language.md#48-motion)). iOS and the web use expo-router's
native stack, which fades under reduce motion. Android draws its own over expo-router's state with
Reanimated ([ADR 0015](adr/0015-draw-androids-page-stack-and-drive-touch-motion-with-reanimated.md)):
a popped page stays until it has left, a covered page is hidden from screen readers and touches, and
the screen reader's focus moves to the title of the page that arrives. While a page can be swiped
away, a view of the local module `apps/app/modules/back-gesture` (`XoloBackGesture`) holds the
system's back and reports the swipe, which Reanimated reads on the UI thread. Otherwise React
Native's own back handling answers, and a sheet or dialog, being a window of its own, takes back
first. The app config turns `predictiveBackGestureEnabled` on, without which there is no progress.
A row whose page is open stays lit (`useLitRow`) and fades on return.

At 768 dp and wider, the host’s sessions list stays beside the open transcript. The sessions
layout holds the connection while resizing across the breakpoint. Narrower windows stack the
list and transcript. Hosts has its own route at every width. The wide list is the design module's
sidebar, grouped into Today and Earlier with the open session marked; the narrow one is a screen
of rows. Both load, refresh and create sessions through the same hook.
[Screen design](design/0002-device-data-and-first-app.md#76-screens)

`SessionListStore` lists every session of the host, newest activity first. A reload reads the
sessions open on the host and the first page of 50 of `session.list`'s stored feed, merged by id;
further pages load as a row within 10 of the end comes into view, until the host gives no cursor.
Older rows already loaded stay until a page covers them again, and a page asked for before a newer
reload is dropped. `sessionRowFrom` builds one row from either shape the host returns.
`SessionListDocument` (schema 2) caches the first 100 rows; a schema-1 list migrates to an empty
one, which `cached()` treats as absent. [Design
0004 §4](design/0004-sessions-and-history.md#4-the-session-list-r8r10-r14-r16)

The store holds a second list, the archived sessions, behind the *Sessions | Archived* switch. It
is read from `GET /api/sessions?archived=only&order=recent`, 50 rows at an offset, until a page is
short; a 404 marks it as a list the host does not have. Both lists are read when a host is shown,
and each has its own pages, failures and reload (`paged-rows.ts`), so paging or reloading one
leaves the other alone. The document keeps the first 100 rows of each. [Design
0004 §4.5](design/0004-sessions-and-history.md#45-the-archived-view-r14)

`LiveStates` asks `session.active_list` every 3 s while a session list is on screen (a route under
another is not), its connection is open and the app is in the foreground (on desktop, the window can
be seen). A row shows "Running" or "Needs you" where its age was, and nothing for any other state.
One failed poll keeps the last answer and a second clears it; stopping clears it at once. [Design
0004 §5](design/0004-sessions-and-history.md#5-live-state-r11)

`SessionActions` renames, archives and deletes sessions through the host's REST routes. Each action
reads `GET /api/sessions/{id}/mutation-snapshot`, sends `PATCH` or `DELETE` with a fresh
`request_id` and the expected revision (delete also its generation), retries once from a fresh
snapshot on `revision_conflict` or `stale_generation`, maps refusals to fixed messages naming only
the host's display name, and applies the host's row to `SessionListStore` only while the list
still shows that host and already has the row; otherwise it refreshes the list rather than invent
one ([design
0004 §7](design/0004-sessions-and-history.md#7-rename-archive-and-delete-r13r15)). REST refusals
keep the host's identifier-shaped refusal code on `HermesErrorDetail`'s `unexpected` and `server`
details, never its prose ([ADR 0014](adr/0014-carry-rest-refusal-codes-on-hermes-errors.md)).

A turn's thinking is a disclosure on the same rail, open while it streams. A running turn ends with
the status line, whose seconds are hidden from screen readers so that a tick announces nothing, and
a failed one with a banner holding the host's message as sent. A plugin card draws its text as
plain text, never Markdown ([design 0005
§6.10–§6.14](design/0005-transcript.md#610-thinking-r32)).

A tool call is a row on the turn's rail that opens in place to its arguments, diff and output, and a
completed turn folds its rows into one chip. What is open is kept above the virtual rows, keyed by
part and turn id, so it survives a row scrolling away and a repaint ([design
0005 §6.8](design/0005-transcript.md#68-tool-rows-and-the-fold-r29-r30)). The line icons' path data is
in `design/icon-paths.ts`, shared by the React Native icons and the transcript's inline SVG. A call
that delegated shows one line per task under its row while it runs and when it is opened ([design
0005 §6.9](design/0005-transcript.md#69-delegated-work-r31)); a running task's time counts from when
this device first saw it running, since the host's `subagent.*` events are read as they arrive.

The transcript follows new output while the view is within 48 px of its end, by scrolling there as
each size change renders; scrolled up, the virtual list keeps the reader's rows still and Jump to
latest shows. A change of width keeps the reader's place too: at the end it stays at the end, and
scrolled up the first message in view stays there. A completed reply's plain text is announced once:
through a hidden live region on desktop, and through `host.announce` on mobile ([design 0005 §6.13
and §10](design/0005-transcript.md#613-following-output-and-jump-to-latest-r36)).

The composer stays on the on-screen keyboard's edge. iOS resizes the screen with
`KeyboardAvoidingView`. Android follows the keyboard frame by frame and resizes nothing: the
composer moves over the body, the transcript's view rises by what the keyboard covers past the empty
room under its last line, and the document pads itself to match. A reader who is scrolled up as the
keyboard opens is not moved; one who scrolls up while it is open rides down with it as it closes
([ADR 0016](adr/0016-follow-androids-keyboard-with-react-native-keyboard-controller.md)).

Messages carry their actions, Copy for now. Where `(hover: hover)` matches, read live inside the DOM
component, a row under the message shows on hover or focus and keeps its place while hidden. A
500 ms touch hold on a bubble or reply text, or the hidden Message actions button, calls
`host.showMessageActions`; the native side looks the id up in the session and opens the design
module's action sheet. The message stays the one the WebView draws. The document only reports where
it is, with the call and then through `host.messageLifted`, and the sheet's scrim leaves a hole
there. Where the sheet would cover it, the native side raises the transcript's view and the hole by
the same animated value as the sheet's own slide, out and back. The document is never scrolled, and
output is not followed while the sheet is open. Where nothing hovers, bubble and
reply text is not selectable, so the hold cannot also select it; code and tool output stay selectable
([design 0005 §7.1](design/0005-transcript.md#71-where-they-are)).

| Platform | How it runs |
|---|---|
| iPhone, iPad, Android | An Expo React Native app on the Hermes engine, as Expo dev builds (not Expo Go: sign-in needs a native module of our own) |
| Windows, macOS, Linux | The same app built with react-native-web, loaded from `app://xolo` in Electron |

Each runtime has two halves:

- The **UI runtime** holds the screens, stores and gateway socket. Screens read host summaries,
  sign-in state, connection state and session data through `useSyncExternalStore`.
- The **trusted runtime** holds host configuration, HTTP, sign-in, secrets and the stored documents.

On mobile the native entry point builds `AppApi` with the Expo storage, HTTP, browser,
cryptography and loopback adapters. Both halves run in one JavaScript runtime. On desktop the
trusted half runs in Electron main and the UI in a sandboxed renderer, joined by one
IPC bridge in the preload script. This split is forced, not chosen: Hermes Agent's CORS refuses the
renderer's HTTP calls to a remote host, and Chromium's `WebSocket` cannot set headers. Hermes
Desktop is built the same way. The gateway socket stays in the renderer; main adds the host's custom
headers to its upgrade request.

On desktop, main builds the `AppApi` and serves it, with every host's `HostApi`, on one IPC
channel, answering only the top frame of the app's own window. The window carries the mark as its
icon where the platform shows one: Windows and Linux draw it in the title bar, macOS the app's own. The preload exposes
`window.xoloDesktop`: `invoke`, the host-change, auth-state and resume-from-sleep events, the
platform, `registerPreview` and `releasePreview`, and nothing else. The renderer rebuilds an
`AppApi` from it with `@xolo/data/ipc`.
Socket headers registered by `socketPrep` are used once, by the next upgrade from the app's window
to exactly that socket endpoint; hosts that share a base URL take turns, so each dial gets its own
host's headers (design 0001 §7.3).

Main also serves each registered `::preview` page from `xolo-preview://frame/<id>`, with no policy,
so an agent-written page runs its scripts and fetches without inheriting the app's CSP. The scheme
is `standard` and `secure` and nothing more; the registry holds pages in memory, caps each at
2 MB, serves one until the renderer releases it when its frame and full-screen view have both
closed, and drops whatever a renderer left when it reloads, crashes or closes. A page's opaque
origin also keeps its socket upgrades from taking the app's one-shot socket headers (design 0005
§6.7, [ADR 0011](adr/0011-sandbox-preview-pages-and-load-host-files-through-the-trusted-runtime.md)).

Desktop main uses `net.request` with redirects disabled. Redirect responses have an empty body.
Main also provides randomness and hashing through `node:crypto`, the system browser through
`shell.openExternal`, and a `node:http` loopback receiver bound only to `127.0.0.1`. The receiver
caps requests at 8 KiB, closes idle connections after 10 s, answers requests with the sign-in page
and delivers only GET targets to the sign-in flow. `createDesktopAdapters` composes these adapters
for the trusted runtime after Electron is ready.

Mobile browser sign-in uses the loopback receiver in `apps/app/modules/loopback-receiver`.
Its Kotlin server uses `ServerSocket`, and its Swift server uses `NWListener`. Both listen on
`127.0.0.1` on an ephemeral port. Android starts a short foreground service while the browser
tab is in front. [Native sign-in decision](adr/0004-native-sign-in-with-loopback-redirect.md)

## Packages

`@xolo/hermes-vendored` and `@xolo/hermes-client` are built. `@xolo/hermes-client` has one entry
point per runtime, so a runtime imports only what belongs in it:

| Entry point | Runs in | Holds |
|---|---|---|
| `/host` | The trusted runtime | `HostSession`, which implements `HostApi`; `Credentials`; `Secret`; the cleartext gate; the adapter interfaces |
| `/gateway` | The UI runtime | `GatewayConnection`, `DialEnd`, the `HostApi` type and the vendored event types |
| `/ipc` | Desktop main and renderer | `serveHostApi` and `createHostApiProxy` |
| `/testing` | Tests | `FakeTransport`, `MemorySecretStore`, `FakeGateway`, `FakeHostApi` |

The host IPC proxy reconstructs a `HermesError` from its JSON detail. A repository error while
building a host session crosses with its `DataError` kind so the renderer can distinguish a
missing header value from an unknown host.

`@xolo/data` builds the trusted `AppApi` from a `DocumentStore`, an `IndexedSecretStore` and the
platform's host-session adapters. `HostRepository` owns saved host settings, and `SessionCache`
shares its write queue so a late refresh cannot restore a removed host's list. `DraftStore` keeps
one bounded draft per session in `drafts.<hostId>` on the same queue. `OfflineTranscriptStore`
keeps transcript copies outside the document store over a small backend interface: it applies
design 0004 §9.2's row and size limits, evicts by `openedAt`, drops copies that do not parse or
come from a newer schema, and checks the host under the repository queue around an off-queue
write. On desktop, main stores each copy as `userData/offline/<hostId>/<sha256(sessionId)>.json`,
written atomically beside a small per-host index that is rebuilt from the copies when damaged.
On mobile, the app keeps copies in `offline-transcripts.db`, a SQLite database of its own in the
platform's cache directory (iOS `Library/Caches`, Android `cacheDir`) with the `copies` table;
tests and the demo still use the in-memory backend.
`HostRepository.remove` deletes the host's secrets, session cache, drafts and offline copies before
its entry; sign-out and a changed URL delete its drafts and offline copies after the sign-in is
gone, an expired sign-in deletes nothing, and Reset Xolo clears the offline store as well. Writes
that began before or during a clear are refused so no draft or copy outlives it. `AppApi.offline`
exposes `get`, `put`, `touch`, `list` and `delete` over the same bridge. Calls through
`AppApi.host(id)` create a `HostSession` on first use. `AppApi` forwards its auth changes with the
host ID. Mobile calls this API directly. Electron main serves it through `@xolo/data/ipc`.
Dependencies point downward, and lint enforces platform-free code in `packages/`.

| Package | Job | Design |
|---|---|---|
| `@xolo/hermes-vendored` | Hermes Agent's `gateway-contract.generated.ts`, `json-rpc-channel.ts`, `json-rpc-gateway.ts` and `gateway-events.ts`, and the `gateway-liveness-policy.ts`, `user-device.ts` and `websocket-url.ts` they import, unchanged, with Hermes Agent's tests for them | [ADR 0006](adr/0006-vendor-hermes-typescript.md) |
| `@xolo/hermes-client` | Host configuration, the cleartext gate, sign-in, credentials, ticket minting, `GatewayConnection` (reconnect and resync), the desktop IPC split | [0001](design/0001-hermes-client.md) |
| `@xolo/data` | Stored documents (hosts, session cache, drafts), offline transcripts, the secret key index, `HostRepository`, `SessionCache`, `DraftStore`, `AppApi` | [0002 §3–§6](design/0002-device-data-and-first-app.md), [0004 §9](design/0004-sessions-and-history.md#9-the-offline-copy-r18-r19), [0004 §10](design/0004-sessions-and-history.md#10-drafts-r20) |
| `@xolo/app` | Every screen and store; the mobile adapters and native modules | [0002 §7](design/0002-device-data-and-first-app.md#7-the-first-app) |
| `@xolo/desktop` | Electron main and preload; the desktop adapters | [0001 §7](design/0001-hermes-client.md#7-desktop-two-processes), [0002 §7.2](design/0002-device-data-and-first-app.md#72-platform-adapters) |

`@xolo/app` and `@xolo/desktop` → `@xolo/data` → `@xolo/hermes-client` → `@xolo/hermes-vendored`.

## Principles

- **All traffic to a host goes through `@xolo/hermes-client`.** The platforms are configured to
  allow plain HTTP. The client requires a per-host opt-in for loopback, private LAN and Tailscale
  addresses or eligible local names.
  [Cleartext rule](design/0001-hermes-client.md#32-transport-security).
- **The UI never sees secrets.** The trusted runtime owns stored credentials and header values.
  Screens and stores get sign-in state. The browser handles passwords, and the secure token and
  header fields clear on submission. The socket opener receives the ticket or token-fallback URL
  for a dial, plus upgrade headers on mobile.
  [Socket preparation](design/0001-hermes-client.md#53-socket-preparation).
- **Draw what the backend sends.** The transcript is a projection of the event stream. The client
  does not invent state the gateway did not report; optimistic UI is marked as such and reconciled.
- **The host is the source of truth after a reconnect.** The vendored client replays missed events
  by sequence number. After every reconnect the client also calls `session.resume` and repaints from
  its transcript, because a socket that dropped for longer than the host's grace window loses its
  session runtime, and replay alone cannot recover that.

## The protocol layer

The vendored channel and gateway client decode the wire protocol. The app projects session
snapshots and message events into the transcript. [ADR 0006](adr/0006-vendor-hermes-typescript.md).

- Hermes Agent keeps the gateway contract's TypeScript types, generated from its Pydantic models,
  and its JSON-RPC channel and gateway client, in `apps/shared/src`. We copy those files, and the
  three more they import, unchanged at the commit pinned in `spec/hermes/contract.properties` and
  run Hermes Agent's tests for them in our CI. The pin is Hermes Agent v1.0.0 (`2e0157dd`).
  `user-device.ts` comes in for its types only: Xolo declares no computer to remote agents, which
  is the vendored client's default.
- Re-pinning is done only with `pnpm hermes:repin`, which fails if the files import anything
  outside the vendored set. CI's `pnpm hermes:verify` fails if the copy differs from the pin.
- The channel gives request ids, timeouts, cancellation, server-to-client requests that are always
  answered (Hermes Agent would block on an unanswered one for up to an hour), the
  opening handshake and the `gateway.ping` heartbeat. The handshake is one `client.hello` when
  `gateway.ready` advertises `resumed_handshake` (a canonical gateway does), and the
  `client.capabilities` probe otherwise. The gateway client replays missed events by sequence
  number after a reconnect, but never decides when to reconnect: `GatewayConnection` does (below).
- The channel ends a socket it finds dead, which `GatewayConnection` reports as `heartbeatLost`:
  45 s without a sign of life, or sooner when a stall probe goes unanswered. When a call is
  waiting, the last ping went unanswered and the socket has been silent for a heartbeat interval
  (15 s), the channel sends one `gateway.ping` probe with a 5 s budget. While a turn runs, Hermes
  Agent's policy allows a second probe, because a busy host can miss the first. The session store
  tells `GatewayConnection.setWorkingSessions` which runtime ids have a running turn; without one
  the first unanswered probe ends the dial, with one the second decides.
- Types are compile-time only. The session store checks fields before using them. Unknown events
  and malformed message deltas leave the connection running.
- Host files — images in replies, `MEDIA:` files and `::preview` pages — load through `HostFiles`
  in `@xolo/hermes-client`, which reads `/api/media`, `/api/files/read` and `/api/media/proxy`
  over `HostApi.request`. On desktop it runs in main, and the renderer receives data URLs only
  (design 0005 §8.1, [ADR 0011](adr/0011-sandbox-preview-pages-and-load-host-files-through-the-trusted-runtime.md)).

## Connections and sign-in

`@xolo/hermes-client` owns sign-in and reconnects. The app owns when a connection runs and what
gets reloaded after a disconnect. [Client design](design/0001-hermes-client.md) ·
[First-app design](design/0002-device-data-and-first-app.md#75-connection-lifecycle)

- Hosts lists up to 32 saved hosts per install. Each has its own configuration, sign-in state and
  session-list cache. Opening a host marks it used. Changing its base URL through `AppApi` clears
  its sign-in so the new host cannot receive credentials issued by the old one.
- **Requests.** One `HostSession` per host, in the trusted runtime, builds every request: the base
  URL with its prefix, a path held to a rule that keeps it on that host, the host's custom headers
  minus the ones Hermes Agent manages, and the bearer. The cleartext gate runs first. Each request
  has one 45 s deadline, and no transport follows a redirect.
- **Sign-in:** every interactive provider (password and OIDC alike) through the browser, with PKCE
  and a loopback redirect; the app never shows a password field. Otherwise, a pasted session token
  ([ADR 0004](adr/0004-native-sign-in-with-loopback-redirect.md)). One sign-in runs at a time
  per host. A browser flow holds the shared receiver. Other hosts can still use token sign-in.
  Cancel releases the receiver for another attempt.
- **Credentials.** The session is stored under `hermes.auth.<hostId>` in the platform's secret
  store. `Credentials` alone hands out the bearer: it refreshes a browser sign-in within 60 s of
  expiry, with one refresh shared by every caller, and retries a 401 once after refreshing. Screens
  receive `AuthState` and `Identity` as sign-in results. Sign-out is local.
- **Tickets for the socket:** a fresh one before every dial, never cached. The web app's ticket
  where the host mints one, `/api/auth/ws-ticket` where it does not (a host running `gateway run`).
  When neither endpoint mints a ticket for a pasted token, the socket opener receives a URL
  containing that token. A minted ticket rides in `Sec-WebSocket-Protocol`.
- **Staying connected.** One `GatewayConnection` per host, in the UI runtime, owns one vendored
  gateway client for the connection's lifetime, so replay cursors survive reconnects. It dials with
  full-jitter backoff from 300 ms to 15 s, starting over after a socket stayed open for 5 s. After
  a refused ticket or upgrade it checks the auth state, and stops in `signInRequired` once the
  sign-in is gone. Calls fail at once with `notConnected` while the socket is down; they are never
  queued. The app shares a connection among the screens and layout using that host. Releasing the
  last reference closes it.
  The `closedByUs` variant was removed from `DialEnd` because `stop()` goes straight to
  `stopped` and a failed wake probe redials immediately
  ([design 0001 §6.2 closing note](design/0001-hermes-client.md#closing-notes)).
  Since v1.0.0 the host's session relay accepts the upgrade before it dials its gateway, and
  closes with 4513 when it cannot reach the gateway or 4514 when it loses it; both are `tryLater`,
  and, since the socket did not stay open, the delays keep growing.
- **Resync.** On a reconnect to a host whose `gateway.ready` advertised `resumed_handshake`, the
  replay of every session with a cursor comes in the answer to the socket's first request,
  `client.hello`. A host that answers it with an error, `-32601` included, gets one
  `session.events.since` per session on the same socket, as before v1.0.0. Either way
  `onResync` waits for the same replay barriers.
  After reconnect and replay, the store calls `session.resume` by stored session ID.
  It adopts the returned runtime ID for events, keeps a partial reply if the snapshot reports a
  running turn, and applies buffered events newer than the snapshot. `wake()` probes the socket
  with `gateway.ping` (2 s).
- **Platform lifecycle.** Mobile wakes on foreground or network return. After 30 s in the
  background it stops the connection. If JS timers were suspended, it checks elapsed time on
  return, rebuilds the connection and reloads the open session. Desktop wakes on system resume,
  network return or the window becoming visible. Live states stop as soon as the app
  leaves the foreground, without waiting the 30 s.
- **The connection bar.** The session screen draws design 0005 §9's bar from one selector in the
  connections store: connecting after a second before the first load, reconnecting with its live
  countdown, offline, and sign-in needed. Offline comes from `expo-network` on mobile and
  `navigator.onLine` on desktop, never from the user agent. While the bar shows, its text is the
  reason given to actions that need the host (R19).
- **Sign-out.** The connection does not watch the auth state. The app's connections store hears a
  sign-out or expiry from `AppApi.onAuthState` and closes the host's connection at once, holding a
  replacement in `signInRequired` until the host signs in again (design 0002 §7.5).
- Proxies: custom headers per host, for example Cloudflare Access service tokens.

## On-device data

- Versioned JSON documents hold the install marker, host settings and each host's latest session
  list. Mobile uses `expo-sqlite/kv-store`. Electron main serialises writes and atomically
  replaces `userData/data.json`. Transcripts are loaded from the host; offline copies live on
  mobile in a separate SQLite database, `offline-transcripts.db`, in the platform cache directory,
  and on desktop under `userData/offline/` (design 0004 §9.6, [ADR 0013](adr/0013-keep-offline-transcripts-in-a-cache-store-of-their-own.md)).
- `DraftStore` keeps one draft per session in the `drafts.<hostId>` document, sharing the hosts
  document's queue. A draft holds at most 50,000 characters; past 512 KiB for a host or 2 MiB in
  all, the oldest `updatedAt` drafts are evicted first, never the one being written. An unreadable
  or newer drafts document is never overwritten (design 0004 §10).
- `IndexedSecretStore` stores host IDs under `xolo.hosts` before writing credentials or any of a
  host's eight custom header values. Secret operations share a queue. After a reinstall, the
  first secret access finds the absent install marker, removes indexed keys that survived and
  writes a new marker. The startup gap for unreadable or newer install records is tracked in
  [archive #110](https://github.com/AzaelCC/xolo-archive/issues/110).
- Mobile uses `expo-secure-store` with device-only Keychain items on iOS and backup exclusions on
  Android. Desktop main uses async `safeStorage` and writes base64 ciphertext to `secrets.json`
  (mode `0600`). On Linux with the `basic_text` backend, secrets stay in memory and Hosts warns
  that sign-in and header values last only until quit.
- Ordinary writes preserve unreadable or newer documents. If the hosts document or desktop
  document container is unreadable, or the hosts schema is newer, Hosts offers a confirmed reset.
  Reset deletes secrets for hosts identifiable from the index or readable hosts document, then
  clears the documents. Desktop can atomically replace a corrupt container during reset.
  [Storage design and closing notes](design/0002-device-data-and-first-app.md)

## Live voice

Not built yet; Phase 2, as [ADR 0008](adr/0008-live-voice-providers.md) decides. Proven in spikes
[archive #22](https://github.com/AzaelCC/xolo-archive/issues/22) (GPT-Live) and
[#1](https://github.com/AzaelCC/hermes-xolo/issues/1) (Qwen Omni, Qwen-Audio Live).

- Every provider is a WebRTC session that the host creates: GPT-Live from Hermes Agent's core
  (`/api/audio/voice-live/session`), others from a route in Xolo's plugin (Qwen Omni first). The
  app posts its SDP offer through `@xolo/hermes-client`; the host exchanges it with the provider
  using the key it holds, which never reaches the app. The media then flows between the device and
  the provider over DTLS-SRTP, not through the host.
- One call client in `apps/app`, with the provider behind an interface; Chromium's WebRTC on
  desktop and `react-native-webrtc` on mobile are passed in. Echo cancellation comes from each
  platform's WebRTC stack. Android needs a speakerphone switch (a small Expo module).
- The live model hands questions to Hermes Agent, and the client runs each one as a `prompt.submit`
  with the `voice-live` surface, then hands the reply back the provider's way. GPT-Live takes
  streamed commentary. Qwen Omni's tool call is answered at once, so the conversation goes on, and
  the result is added as a user message once the call is quiet. Without this the call stalls.
- GPT-Live needs an OpenAI key on the host and costs $0.05 a minute; Qwen Omni needs a Qwen Cloud
  key and the plugin, and is billed by tokens, a fraction of that.
- Qwen-Audio Live, a second Qwen provider, takes GPT-Live's streamed commentary and bills about
  $0.043 a minute. Its session lives on a connection from the host to Qwen, which the plugin keeps
  open until the call ends.

## Push (Phase 3)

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

## Android release packaging

- `package:android` reads the release metadata file and generates a fresh Android project with
  Expo. The release config applies the version name and code and removes the template's debug
  signing from the release variant. Gradle builds one unsigned `arm64-v8a` APK with the build
  cache disabled. Development prebuilds use the default Expo settings.
- `sign:android` aligns and signs the APK with Android SDK build tools, removes its temporary
  keystore and checks the signed APK's certificate, alignment, application ID, versions and ABI.
  It places the verified APK in the requested output directory and reports its minimum SDK.
  [Design 0009 §5](design/0009-first-pre-release.md#5-android-package).

## Desktop release packaging

- `package:release` uses the release metadata to stage a fresh Expo web export and Electron
  main and preload in `app.asar`. The checked-in manifests keep their development versions.
- On the target OS, electron-builder creates an ad hoc-signed arm64 DMG, a per-user x64 NSIS
  installer or an amd64 DEB with an AppArmor profile for the installed executable. The packager
  checks the native versions, architecture and app contents from the finished installer and
  verifies the macOS signature. Windows verification uses the full 7-Zip CLI to open the NSIS
  payload. The command writes one verified file under `apps/desktop/dist/release/`.
  [Design 0009 §4](design/0009-first-pre-release.md#4-desktop-packages).

## Release pipeline

- `release.yml` starts only on a `v*` tag push and only in the upstream repository. Its `prepare`
  job checks that the tag's commit is in `main`'s history, writes `release-metadata.json` with
  `release-metadata.mjs`, and names the four artifacts to download in the run summary. The three
  desktop builds and the Android build package that commit, each on its own runner, and upload one
  artifact named after its target, the tag and the commit.
- `publish` waits on the `release-publish` approval and is the only job with write access. It
  downloads this run's four artifacts and runs `release-publish.mjs`, which checks their names,
  directories and digests against the metadata and the remote tag, then publishes the pre-release.
  [Design 0009 §6](design/0009-first-pre-release.md#6-stage-and-publish).

## Testing

- Vitest unit tests for everything platform-free: the client, the data layer, stores and
  event-to-transcript logic, with fakes for the adapters and fake timers.
  `@xolo/hermes-client/testing` provides a scripted HTTP transport, an in-memory secret store and
  a scripted gateway behind a fake socket opener. A test scans errors and printed objects for a
  known token, so a leaked secret fails the build.
- The data tests inject storage failures and exercise migrations, index cleanup, repository and
  cache ordering, and IPC error types. Desktop tests use temporary directories and a fake
  `safeStorage`, including the memory-only Linux backend. React Native Testing Library exercises
  the shared screens against fake hosts and gateways, including the 767/768 dp layout boundary.
  Components using Reanimated run in Vitest through the Worklets Babel plugin and Reanimated's test
  resolver ([ADR 0015](adr/0015-draw-androids-page-stack-and-drive-touch-motion-with-reanimated.md)).
- Hermes Agent's own tests for the vendored files, unchanged.
- A live suite against a real Hermes Agent, `pnpm test:live`, opt-in by URL and token and never
  part of `pnpm check` or CI. Against `gateway run`'s private listener, at the pin, it signs in with
  a session token, dials, streams a prompt, reconnects through `client.hello`, and recovers a drop
  longer than the host's orphan grace with `session.resume` ([LIVE_TESTS.md](LIVE_TESTS.md)).
- The Android loopback server has JVM tests. Browser sign-in exercised the Swift receiver on iPad
  and the Android receiver on a physical phone. The maintainer verified the first-app flows on
  iPad Air, Galaxy S23+, macOS and Windows 11.
  Linux checks, including sign-in without a keyring, remain pending and were accepted as
  non-blocking. [Device sign-off, archive #50](https://github.com/AzaelCC/xolo-archive/issues/50#issuecomment-7534162433)
  · [Windows follow-up, archive #50](https://github.com/AzaelCC/xolo-archive/issues/50#issuecomment-7535509228)
- CI runs type-check, lint, unit tests, the web, Android and iOS bundles and the pin check on Linux
  for pushes to main and for PRs. Windows and macOS run on demand. A second Linux job generates
  the Android project from clean and runs the native modules' JVM unit tests.
  iOS builds run on a macOS runner on demand, for release tags and on PRs that change `ios.yml`.

## Phases

Phases, their exit criteria and their features are in [ROADMAP.md](ROADMAP.md).
