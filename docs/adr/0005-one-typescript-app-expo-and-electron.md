# ADR 0005: Xolo is one TypeScript app: Expo React Native on mobile, Electron on desktop

- **Status:** Accepted (spike [archive #22](https://github.com/AzaelCC/xolo-archive/issues/22) was a go)
- **Date:** 2026-12-06; spike results 2026-12-07

## Context

Xolo started as an Android client. The goal is now wider: Xolo runs on **iPhone, iPad, Android
and desktop** (Windows, macOS, Linux), and users should not have to depend on other clients that
exist only on some devices or do less. The Hermes web app has no artifacts browser, rich cards or
live voice. Conduit covers only Apple devices and desktop, and it gets its richest features from a
third-party plugin we do not use ([ADR 0002](0002-depend-on-hermes-only.md)). One maintainer
cannot build and keep four native apps in step, so Xolo needs one codebase with thin per-platform
layers.

What the platform choice has to live with (Hermes Agent facts at the pinned commit `7e39facb`):

- **Hermes refuses browser clients served from other origins.** CORS admits only the host's own
  loopback origins ([`web_server_boundary.py` L234](https://github.com/NousResearch/hermes-agent/blob/7e39facb66f32a81d68f943ab3c033ee5f9909de/hermes_cli/web_server_boundary.py#L234)),
  and the WebSocket gate closes any `http(s)` `Origin` that is not the host with code 4403
  ([L288–L324](https://github.com/NousResearch/hermes-agent/blob/7e39facb66f32a81d68f943ab3c033ee5f9909de/hermes_cli/web_server_boundary.py#L288-L324)).
  Native clients and non-web origins (`app://`, `file://`) pass; the credential check is the
  boundary for them.
- **Native sign-in redirects only to loopback** (`http://127.0.0.1` or `[::1]`,
  [`dashboard_auth/routes.py` L334](https://github.com/NousResearch/hermes-agent/blob/7e39facb66f32a81d68f943ab3c033ee5f9909de/hermes_cli/dashboard_auth/routes.py#L334)).
  A web page cannot listen on loopback; an app can ([ADR 0004](0004-native-sign-in-with-loopback-redirect.md)).
  Conduit uses this flow on iOS, so it works there.
- **Hermes maintains the protocol in TypeScript.** `apps/shared/src` holds the generated contract
  types (`gateway-contract.generated.ts`, kept in step with the server by Hermes' own CI), the
  JSON-RPC channel (`json-rpc-channel.ts`) and reconnect with replay (`json-rpc-gateway.ts`). None of
  them imports browser or Node APIs, and all are MIT.
- **The rich chat content is web content.** Markdown, math, Mermaid, the HTML pages Hermes draws
  with `::preview`, diff cards and artifacts are HTML, CSS and JavaScript. Hermes Desktop and
  Conduit Desktop render them with React libraries; Conduit iOS draws pages in a web view.
- **Electron is the proven desktop route.** Hermes Desktop and Conduit Desktop are both Electron
  apps. Chromium brings WebRTC and echo cancellation, which live voice needs.
- **Some things are native on mobile whatever we pick**: live audio with echo cancellation and
  locked-screen calls, CallKit and its Android equivalent, push with actions (and on iOS a
  Notification Service Extension), widgets, Live Activities and a Watch app.
- **A web app (PWA) would need HTTPS on every host.** Install, service workers, push and the
  microphone need a secure context, and Xolo supports plain HTTP to LAN and Tailscale hosts. On
  iOS, a PWA also gets no notification actions and no audio once the screen locks.

## Decision

We build Xolo as **one TypeScript codebase**: an Expo React Native app for iPhone, iPad and
Android, and the same app built with react-native-web and packaged in Electron for Windows, macOS
and Linux. We use Hermes' own TypeScript contract types, JSON-RPC channel and gateway client,
vendored unchanged at the pinned commit. Per-platform code stays thin and behind interfaces:
native modules (Swift, Kotlin) on mobile, Electron's main process on desktop. Spike
[archive #22](https://github.com/AzaelCC/xolo-archive/issues/22) tested this on every device available; its
results are recorded below. It was a go, and it fixes these parts of the shape:

- **Mobile runs as Expo dev builds**, not in Expo Go: sign-in needs a native module of our own.
- **On desktop, HTTP and secrets live in Electron's main process**, behind IPC; the gateway socket
  stays in the renderer, with custom headers added by main. The renderer loads from `app://`.
- **The chat transcript is one Expo DOM component**: React DOM with Hermes Desktop's renderers
  (streamdown, KaTeX, Mermaid, sandboxed `::preview` frames) and a virtualized list, the same code
  in a WebView on mobile and in the page on desktop.
- **After every reconnect the client calls `session.resume`** and repaints from the stored
  transcript, as Hermes Desktop does; event replay alone does not recover a dropped socket.
- **Live voice is Hermes' GPT-Live over WebRTC**, one call client with the WebRTC implementation
  passed in (Chromium on desktop, `react-native-webrtc` on mobile). The client runs the live
  model's delegations through the gateway.

## Spike results

From spike [archive #22](https://github.com/AzaelCC/xolo-archive/issues/22), run 2026-12-06 to 2026-12-07 (time box
ending 2026-12-16).

**Verdict: go.** No item failed on any device. Every item passed, or passed in the part that was
run, on the iPad, Android, Windows and macOS. Three are partial:

- Sign-in (2), everywhere: browser sign-in passed; a pasted deployment token was not tried, because
  the host has none.
- Stream and recover (4), on the iPad, Android and Windows: streaming passed; the network drop and
  recovery were run only on macOS. The recovery code is the same TypeScript on all four.
- Gateway connection (3), on the iPad: the socket opened, but the custom header was captured on the
  wire only from Electron and Android.

No iPhone was available, so the iPhone column, including the locked-screen voice check, is the one
gap that matters; the iPad ran the same iOS build. The maintainer accepted this gap on 2026-12-07.
Linux, a nice-to-have, was not run. What the go
costs is in Consequences: native code we did not expect (a foreground service for Android sign-in,
the speakerphone switch for calls), the delegation handling live voice needs, and macOS runner
minutes for iOS builds.

The prototype is kept at the tag
[`spike-22-prototype`](https://github.com/AzaelCC/hermes-xolo/tree/spike-22-prototype/spike)
(Expo SDK 58, React Native 0.88, react-native-web 0.21, Electron 45, TypeScript 6.0). Its README
gives the steps for running it on a device.

Live host: Hermes Agent **v0.23.6** (tagged 2026-12-01), reached from
the Mac on loopback and from devices over HTTPS, with `wss://` for the socket. That is
older than the pinned commit `7e39facb`. It runs
`gateway run`. No deployment token
(`HERMES_DASHBOARD_SESSION_TOKEN`) is configured, so browser sign-in is the only way in. No iPhone is available: iOS rows are filled from the iPad,
and the iPhone-only locked-screen voice check (item 6) cannot be run.

| # | Item | iPhone | iPad | Android | Windows | macOS | Linux |
|---|---|---|---|---|---|---|---|
| 1 | Hermes' TypeScript, unchanged | no device | **pass** | **pass** | **pass** | **pass** | not run |
| 2 | Sign-in (PKCE, loopback) | no device | partial | partial | partial | partial | not run |
| 3 | Gateway connection, Origin | no device | partial | **pass** | **pass** | **pass** | not run |
| 4 | Stream and recover | no device | partial | partial | partial | **pass** | not run |
| 5 | Rich content | no device | **pass** | **pass** | **pass** | **pass** | not run |
| 6 | Live voice | no device | **pass** | **pass** | **pass** | **pass** | not run |
| 7 | Secrets survive restart | no device | **pass** | **pass** | **pass** | **pass** | not run |
| 8 | One repo, one build | no device | **pass** | **pass** | **pass** | **pass** | not run |

Android is a Galaxy S23+ (SM-S916B) on Android 16, running a dev build and an arm64 release build.
The iPad is an iPad Air (5th generation) on iPadOS 27.2, running a release build signed with a
free Apple account. Windows is a Windows 11 PC (x64) running the packaged Electron app, built on the
Mac.
"Partial" means part of the item passed and the rest was not run, as described below.
"No device" means there is no iPhone to test on.

**1. Hermes' TypeScript.** The closure is four files: `gateway-contract.generated.ts`,
`json-rpc-channel.ts`, `json-rpc-gateway.ts` and `gateway-events.ts`. They import only each other.
Vendored with zero edits:

- They type-check under `strict` in their own package and inside the Expo app's config
  (`expo/tsconfig.base`, which includes the DOM lib). They also pass `noUncheckedIndexedAccess`,
  `noImplicitOverride` and `noPropertyAccessFromIndexSignature`, but not
  `exactOptionalPropertyTypes` (5 errors in Hermes' options plumbing). We cannot turn that flag on
  for code that type-checks these sources, unless the vendored package is built to declarations
  first.
- Hermes' own tests for them run unchanged against the vendored copy: 4 files, 44 tests pass.
- Metro bundles them for Android and iOS, and the release export compiles them to Hermes bytecode.
  One shim was needed, in config only: Metro does not map the TS-ESM specifier `./x.js` to `./x.ts`,
  so `metro.config.js` retries such imports without the extension.
- Meta's `hermesc` compiles them as ES2022 with no Babel step. Its undeclared-global warnings list
  what the host must provide: timers, `WebSocket` (read statically as `WebSocket.OPEN`), `URL`
  (`.protocol` validates the socket URL), `TextDecoder` (created when the module loads), and
  `DOMException`/`AbortSignal` (only when a call is aborted).
- In Electron on macOS (react-native-web build, sandboxed renderer) every runtime check passes. So
  does a stream → drop → reconnect → replay scenario that drives the unchanged
  `JsonRpcGatewayClient` with a fake socket, including live frames that race the replay answer.
- Android, on the Hermes JS engine: every global the vendored code needs is there (`TextDecoder`,
  `URL` with `.protocol`, `DOMException`, `AbortController`, `WebSocket.OPEN`), and the replay
  scenario passes: pass. React Native has no Web Crypto (`crypto` is undefined); the vendored code
  does not use it, and the app gets random bytes and SHA-256 from `expo-crypto`.
- iOS, on the same engine: the same checks and the replay scenario pass, and `crypto` is likewise
  undefined: pass.
- Windows, packaged Electron app: every check and the replay scenario pass: pass.

**3. Gateway connection.** `JsonRpcGatewayClient` takes a `socketFactory`, so the subprotocols and
headers stay outside the vendored code. What each platform sends, checked against Hermes' own
`ws_host_origin_reason` at the pinned commit:

| Client | Origin sent | Gate |
|---|---|---|
| Electron, packaged renderer on `app://xolo/` | `app://xolo` (captured) | admitted (non-web scheme) |
| Electron, dev renderer on `http://localhost:<port>` | that origin | **refused**; dev builds must rewrite `Origin` in `onBeforeSendHeaders` or load from `app://` |
| React Native, Android | `http(s)://<host>[:port]` of the URL dialed (`WebSocketModule.kt`, `getDefaultOrigin`) | admitted |
| React Native, iOS | not captured | admitted (live on the iPad) |
| Electron on Windows, packaged on `app://xolo/` | as on macOS | admitted (live) |
| A host behind a public name not declared to Hermes | any | refused with `host_mismatch`, as for every client: host configuration, not platform |

Electron sent both subprotocols and a custom header injected by main through
`webRequest.onBeforeSendHeaders` (captured on the wire). Windows runs the same main-process code.
React Native's `WebSocket` takes headers as a third constructor argument. On Android this was
captured too: the app connected through a logging proxy on the Mac (reached over USB with
`adb reverse`), and a test `cf-access-token` header arrived with its value intact on both ticket
calls and on the `/api/ws` upgrade, which then reached `open` and streamed a reply. React Native on
Android also sends an `Origin` built from the URL it dials; it matched the host, so the gate let it
through. On the iPad the header was not captured: iOS uses a different native WebSocket, and the
only way for the iPad to reach the proxy was a LAN listener, which was not opened. Item 3 is partial
there; the socket itself reached `open`. **HTTP is different on desktop:** Hermes' CORS admits only loopback
pages, so the renderer cannot call `POST /api/webapp/socket-ticket` on a remote host. HTTP has to
go through Electron's main process (`net.fetch` over IPC), which is what Hermes Desktop does
(`ipcMain.handle('hermes:api')`). React Native's `fetch` has no CORS.

Live on macOS: the app minted a ticket, dialed `/api/ws` from `app://xolo` and reached `open`. That
is a pass. **Correction for design 0001 §5.1, for any platform:** only Hermes' `webapp` surface
mints `POST /api/webapp/socket-ticket`. A host running `gateway run` (the `gateway` and `dashboard`
surfaces) answers 404, "Webapp gateway tickets are unavailable on this surface"
(`web_routers/webapp.py`, `web_server_surface.py`). Clients must fall back to
`POST /api/auth/ws-ticket`, which needs a provider session. `/api/ws` redeems both the same way,
through the `hermes-gateway-ticket.` subprotocol. The pinned source agrees: at `7e39facb` the
`gateway` and `dashboard` surface policies set `gateway_ticket=False`
([`web_server_surface.py`](https://github.com/NousResearch/hermes-agent/blob/7e39facb66f32a81d68f943ab3c033ee5f9909de/hermes_cli/web_server_surface.py)),
and `issue_socket_ticket` answers 404 on them
([`web_routers/webapp.py`](https://github.com/NousResearch/hermes-agent/blob/7e39facb66f32a81d68f943ab3c033ee5f9909de/hermes_cli/web_routers/webapp.py)).

Live on Android: the same fallback minted a ticket and the socket reached `open` over
`wss://`: pass. The same on the iPad and on Windows: pass.

**4. Stream and recover.** The replay logic is Hermes' and passes its own tests and the portable
scenario (item 1). Live on macOS, unattended: the app streams a long reply. After 15 deltas the
connection to the host is frozen for 50 s, a silent stall like airplane mode, then killed and
restarted.

- The client side passed. The 45 s heartbeat deadline caught the stall. Reconnects failed while
  the network was down, then a fresh ticket reconnected. The client then asked
  `session.events.since` with its watermark.
- The host could not replay. v0.23.6 answered `events: []`, `truncated: true`, and
  `session.events.stats` showed no ring for any session: the ring had been freed (`truncated`
  means a deliberate free, not overflow). The pinned source explains why, so this is not a
  v0.23.6 quirk. At `7e39facb`, when the last socket of a session drops, a session created with
  `close_on_disconnect` is reaped at once; any other (the spike's) is parked for a grace window,
  20 s by default (`ws_orphan_reap_grace_s`), then reaped unless a socket re-attached. Reaping frees
  the ring (`session_lifecycle.py`, `forget_session`). The drop lasted 50 s, past the window. So
  replay can cover drops shorter than the grace window; longer ones need `session.resume`. The vendored client
  then did what Hermes intends: it skipped the gap rather than paint a reply with holes. The app is
  expected to re-fetch the transcript, as Hermes Desktop does. A Kotlin client would get the same
  answer.
- With the re-fetch Hermes intends, it passes. After every reconnect the probe calls
  `session.resume` with the stored session id. That re-attaches the new socket and returns the
  transcript and whether the turn is still running. The 283 characters on screen before the drop
  were an exact prefix of the stored 6,280-character reply. Hermes strips leading whitespace when
  it stores, so the comparison ignores it. The screen then showed the stored reply in full, with
  nothing lost or doubled.
- Things the app must handle. `session.resume` can return a **new runtime session id**; later
  events use it. A drop before the first event leaves no watermark, so only the resume recovers it.
  Without a resume, live events from a turn still running would not reach the new socket. Hermes
  Desktop works the same way, and the rewritten design 0001 has to say so.
- Android, partial. Streaming passes: a 6,280-character reply arrived as 249 deltas, and the
  streamed text equals the stored reply (apart from the leading whitespace Hermes strips). The drop
  was not run on the device. Two things learned trying: airplane mode does not cut the connection
  on this phone (Samsung keeps Wi-Fi on in airplane mode once the user has used it there), while
  turning Wi-Fi and mobile data off aborts the socket at once (`1006`, "Software caused connection
  abort"). The recovery path is the same TypeScript that passed on macOS.
- iPad, partial, as on Android: 215 deltas, the streamed text equals the stored 5,488-character
  reply; the drop was not run.
- Windows, partial, the same: 215 deltas, exact match, no drop.

**7. Secrets.** On macOS the host and the access token were stored with Electron's `safeStorage`
and restored after the app was quit and relaunched: pass. The prototype uses the synchronous API,
which Electron 45 deprecates; production code would use the async one. Mobile uses
`expo-secure-store` (Keychain and Keystore). On Android the host and token were restored after the
app was force-stopped and relaunched: pass. The same on the iPad, from the Keychain: pass. On
Windows, Electron's `safeStorage` (DPAPI) restored them after a restart: pass.

**8. One repo, one build.** One pnpm workspace (`packages/hermes-vendored`, `packages/probe`,
`apps/mobile`, `apps/desktop`). `pnpm check` type-checks all four and runs the tests in about 4 s
on the Mac. Notes: pnpm 12 blocks dependency build scripts until approved (`allowBuilds` for
`esbuild` and `electron`). Android and iOS need dev builds, not Expo Go, because sign-in needs a
native module (below). Android: `expo prebuild` and Gradle from the same workspace. The first
build took 14 minutes, most of it downloading the NDK and compiling React Native's C++ for four
ABIs. Limited to arm64, a rebuild takes under a minute and a release build about 3 minutes. One
trap: Gradle's release bundle task did not notice a change to a DOM component's stylesheet and
shipped the old one, until it was forced with `--rerun`. CI must not trust that cache. iOS:
`expo prebuild` and CocoaPods from the same workspace; React Native now ships prebuilt for iOS, so
the first full release build took about 2.5 minutes. Signing with a free Apple account works for
testing (Xcode picks the personal team, the app runs for 7 days, and the user trusts the developer
once in Settings); distribution needs a paid account. Windows: `@electron/packager` built the
Windows x64 app on the Mac with no Wine, from the same `build/` output (main and preload are esbuild
bundles, so the package holds no `node_modules`). Unsigned, so SmartScreen warns on first run. One
bug showed only there: a default parameter (`cfg = host`) shadowed by a `const host` in the function
body was bound to the wrong variable by Metro's web minifier, while the Hermes builds were right.
The app should lint against shadowing.

CI, measured with a throwaway workflow on the spike branch (GitHub-hosted runners, private repo):

- Windows (`windows-latest`): `pnpm install` and `pnpm check` in one command, 61 s for the whole
  job; all four packages type-check and 51 tests pass. This is the Windows check item 8 asks for.
- iOS (`macos-latest`, image `macos-26-arm64`, Xcode 26.6): from a clean machine, `expo prebuild`
  and `pod install` took 2 min and the unsigned release build 1.6 min; 4.4 min for the job. The
  job waited 10.5 min in the queue for a macOS runner first; queue time is not billed.
- Cost at the 2026 rates (billed per started minute of each job): macOS $0.062/min, so about
  $0.31 per iOS build, or 50 of the plan's included minutes (macOS counts 10x). Windows $0.010/min
  (2x), Linux $0.006/min (1x). The free plan's 2,000 included minutes cover about 40 iOS builds a
  month, or several hundred Windows or Linux checks. Practical split: type-check, tests and the
  Android build on Linux for every push; iOS only on demand or before a release.

**2. Sign-in.** Partial everywhere: browser sign-in passed on every device, and the pasted token
was not tried, because the host has no deployment token and setting one means restarting it. The
token field feeds the same `Authorization: Bearer` path that every signed-in run used (sign-in and
restore both put the token there), so the untested part is the host's handling of a deployment
token, not the client.

On macOS browser sign-in was a live pass against the host. Electron's main process ran PKCE
with a loopback receiver on `127.0.0.1:<random port>` and opened the system browser. The user signed
in on Hermes' own page. The redirect reached the receiver, and
`/auth/native/token` returned an access token. The credentials never reached the app.

**2 on mobile (browser sign-in passes on Android and iPad).** Hermes accepts only an IP-literal loopback
redirect (RFC 8252 §8.3), so the app needs a loopback HTTP listener, which React Native lacks. It
is a local Expo module of about 100 lines per platform: a `ServerSocket` on `127.0.0.1` in Kotlin,
an `NWListener` on the loopback interface in Swift. The PKCE flow itself is shared TypeScript with
unit tests (state check, stray requests such as `/favicon.ico`, verifier against challenge). The
Swift listener was compiled and tested on the Mac against real HTTP requests, including that it
cannot be reached on the LAN address.

On Android the in-app browser does not keep the app in the foreground. While the Custom Tab is in
front the app is a cached process, and Android's freezer suspended it about 10 s after the browser
opened. The redirect then reached the socket and waited there unanswered, and the page hung.
**The fix is a foreground service held only while sign-in waits:** type `shortService` (Android
14+), which needs no extra permission and is capped at about 3 minutes. With it the process was
not frozen, the redirect was answered, and `/auth/native/token` returned a token: pass. The same
service is needed by the native Kotlin plan ([ADR 0004](0004-native-sign-in-with-loopback-redirect.md)),
so this does not favour either option. Smaller findings: `WebBrowser.dismissBrowser()` does nothing
on Android, so the tab stays in front after sign-in and the app should bring itself back; and the
app must disable the sign-in button while a sign-in is in progress, since a second press replaced
the first receiver.

On the iPad it passed with no workaround: the app kept running while the Safari sheet was in
front, the redirect was answered, and the sheet closed itself after sign-in.

On Windows it passed as on macOS (Electron's main process, the default browser). Chrome with
"Use secure DNS" on bypasses the system resolver and cannot resolve tailnet (MagicDNS) names; it
is a setting on that machine, but sign-in help should mention it.

**5. Rich content.** The transcript is one Expo DOM component (`'use dom'`): plain React DOM in
Electron and on web, one WebView for the whole list on iOS and Android, so the rendering code is the
same everywhere. It uses Hermes Desktop's libraries: `streamdown` 2.7 with `@streamdown/math`
(KaTeX, `$…$` inline as Hermes enables it) and `@streamdown/code` (Shiki, loaded after first
paint), `pele` for Mermaid, `@tanstack/react-virtual` for the list, and a sandboxed
`allow-scripts` iframe for `::preview` cards, sized by a script injected into its `srcdoc`.

- macOS, Electron, 500 messages (every tenth with code, math, a diagram or a card): pass. The
  checks test what renders, not only markup: highlighted code on separate lines in at least three
  colors, inline and display math with the KaTeX font loaded, a Mermaid SVG, the sandboxed card and
  a table. A screenshot confirmed it. Scrolling top to bottom in 10 s ran at 117–120 fps on four
  runs, worst frame 24–33 ms, no long frames. One earlier run had a single 267 ms frame, cold, not
  seen again; the pass rule fails any frame over 250 ms.
- Found on the way: streamdown is styled with Tailwind classes, so without Tailwind code lines run
  together and tokens lose their colors. The app needs Tailwind in the transcript (the prototype
  uses a small stand-in stylesheet). Metro bundles `katex.min.css` but not the fonts it points to,
  on web and in DOM components alike; the prototype inlines the 20 woff2 fonts as a generated
  stylesheet. Shiki's full set of grammars and themes makes the transcript bundle 13 MB (296
  chunks); the app should load a short list of languages.
- `::preview` from a remote host: Hermes Desktop reads the file from disk and falls back to an
  attachment card for remote gateways. Xolo can do better: on the live host,
  `GET /api/files/read?path=` with the bearer token returned the file as a `data_url`. Which root
  a directive's relative path resolves against is for the design.
- Android, release build, same 500 messages in the system WebView: pass on three runs out of three.
  Every render check passed, confirmed on screen. Scrolling ran at 115–116 fps on a 120 Hz
  display, median frame 8.3 ms, 99th percentile 16.8 ms. The worst frame, 75–84 ms, was always the
  first screen, while the showcase message with the diagram and the card loaded.
- Found on Android: in the native host of a DOM component, `#root` is a flex container, which it is
  not on web or in Electron. The transcript's scroller shrank to its content, which is all
  absolutely positioned (the virtual list), so every row was 0 px wide and nothing showed, while
  every DOM check still passed. One CSS line fixes it (`flex: 1; width: 100%`). Rendering checks
  must include on-screen geometry, not only what is in the DOM.
- iPad, release build, in WKWebView: pass. Every render check passed, confirmed on screen.
  Scrolling ran at 60 fps, the full rate of this 60 Hz display: median frame 17.0 ms, 99th
  percentile 21 ms, worst frame 66 ms on the first screen. One run.
- Found on the iPad: its WebView reports a Mac user agent ("Macintosh; Intel Mac OS X"), because
  iPadOS asks for desktop sites by default. The app must not detect the platform from the
  WebView's user agent.
- Windows, packaged Electron app: pass. Every render check passed, and scrolling ran at 144 fps on a
  144 Hz display: median frame 6.9 ms, worst 14 ms, no long frames. One run.

**6. Live voice.** One client, `apps/mobile/voice.ts`, written after Hermes Desktop's
`voice-live.ts`: a microphone track and an `oai-events` data channel on one `RTCPeerConnection`, the
SDP offer posted to `/api/audio/voice-live/session`, the answer applied. The WebRTC implementation is
passed in (Chromium's on desktop, `react-native-webrtc` on mobile), so the call logic is shared. It
asks for echo cancellation, noise suppression and automatic gain, and logs what the platform applied.
The host needed an OpenAI API key for GPT-Live (`hermes auth add openai-api`); the model is
`gpt-live-1`, and a call is billed per second of session.

- macOS, Electron: pass. A 110-second conversation through a USB microphone, with the reply on the
  Mac's speakers. Chromium applied echo cancellation, noise suppression and gain control. The call
  connected 1.6 s after the click; the first words were transcribed 2 s after they were spoken and
  the reply started 0.7 s later. Talking over the reply interrupted it, and none of the reply's
  words appeared in the transcript of the user's speech: no echo. Hermes billed 107 s.
- Android, release build, `react-native-webrtc` 155: pass. Three calls (61, 15 and 15 s billed),
  connected 0.6–1.0 s after the tap, on the phone's loudspeaker (`TYPE_BUILTIN_SPEAKER`). The user
  interrupted the reply three times and it changed course each time, including switching to
  Spanish; none of the reply's words appeared in the user's transcript. Unlike Chromium,
  `react-native-webrtc` reports no track settings, so what echo cancellation Android applied cannot
  be read back; the transcripts are the evidence.
- iPad, release build, `react-native-webrtc` 155: pass. A 109-second call (103 s billed) on the
  iPad's speakers. `react-native-webrtc` put the audio session in `PlayAndRecord` with the
  `VoiceChat` mode, which turns on Apple's voice processing (echo cancellation) without any code
  of ours. It connected 3.9 s after the tap. The user interrupted the reply about eight times
  (simpler, Spanish, Mexican, Argentinian, Spain's Spanish, sound effects) and it changed course
  each time; none of the reply's words appeared in the user's transcript.
- Windows, packaged Electron app: pass. A 63-second call (59 s billed) through the "NVIDIA
  Broadcast" virtual microphone. Chromium applied echo cancellation, noise suppression and gain
  control. It connected 2.0 s after the click. The user interrupted the reply three times and it
  changed course each time; while the reply played the microphone level stayed at 1 of 128, and
  none of the reply's words appeared in the user's transcript. NVIDIA Broadcast does its own noise
  removal, so this run does not separate Chromium's echo cancellation from it.
- Found on Windows and Android: the first attempt failed to resolve the tailnet name
  (`ERR_NAME_NOT_RESOLVED`, `UnknownHostException`) while Tailscale was reconnecting. The app must
  say so plainly and let the user retry.
- Found on Android: a WebRTC call starts on the earpiece. Moving it to the loudspeaker takes a few
  lines of native code (`AudioManager.setCommunicationDevice`), which the spike's own Expo module
  provides. The audio mode stayed `MODE_NORMAL`.
- Found on macOS: with the laptop lid closed, the default microphone (the built-in one) is off and
  the call is silent with no error. The app needs a microphone picker and a level meter.
- Found: the live model hands questions it cannot answer to the Hermes agent
  (`session.delegation.created`) and waits for the result. The spike does not run delegations, so
  the call stalled ("just give me a second") until the user changed the subject. A real client must
  run each delegation through the gateway and send the result back, as Hermes Desktop does; that is
  part of the work live voice costs.

Also recorded, without pass or fail:

- **App size.** Android release APK, arm64 only: 35.5 MB; the largest parts are WebRTC (12 MB),
  React Native (6.7 MB) and the transcript's web bundle (the Shiki grammars, above). iOS release
  app: 55.3 MB. Windows: 154 MB zipped, 370 MB unpacked, almost all of it Electron; the app itself
  is a 12.5 MB `app.asar`. The JS bundle is about 1.5 MB of Hermes bytecode on mobile and 415 KB on
  web, with the template app plus the vendored client.
- **Cold start on the Android phone** (S23+, arm64 release build, five launches after a force
  stop): first frame in 148–180 ms (median 153), and the app's JavaScript running 271–301 ms
  (median 280) after the launch command. That is the spike's small app; the real one will load
  more before its first screen.
- **Developer experience, Windows vs the Mac.** All the work was done on the Mac, which builds every
  target: iOS (it has to), Android, and the Windows app with `@electron/packager` and no Wine. On
  Windows, `pnpm check` runs in one command (in CI, 61 s for the whole job). Day-to-day development
  on Windows was not tried; it would cover everything but iOS.
- **Native code we did not expect.** Two pieces, both small. Android freezes a cached app while the
  sign-in Custom Tab is in front, so the loopback receiver holds a `shortService` foreground service
  while it waits. A WebRTC call on Android starts on the earpiece, so a call needs a speakerphone
  switch (`AudioManager.setCommunicationDevice`); iOS needed nothing. The loopback receiver itself
  was expected (ADR 0004).

## Consequences

Easier:

- Every device from one codebase; a feature is built once, with per-platform work only where the
  platform is different.
- Protocol upkeep shrinks: re-pinning Hermes means copying Hermes' files at the new commit, which
  Hermes keeps correct. We stop maintaining our own generator and our own port of the channel and
  gateway.
- Rich content uses the best rendering libraries there are, the same ones Hermes Desktop uses, with
  one rendering path for every platform.
- Desktop voice gets WebRTC and echo cancellation from Chromium.

Harder, or newly required:

- react-native-web inside Electron is less paved than React Native on mobile. Libraries must
  support both, or sit behind an interface with one implementation per side. Desktop needs layouts
  of its own (sidebar, windows, keyboard shortcuts).
- Native modules are still written in Swift and Kotlin for audio, calls, push, secure storage,
  widgets, Live Activities and the Watch. They are thin by intent, not by default; each one needs
  an interface in TypeScript and its own tests.
- iOS needs a Mac, Xcode and, before push or CallKit work, the Apple Developer Program. CI needs a
  macOS runner for iOS builds: about $0.31 or 50 included minutes per build, after a queue wait of
  ten minutes on the day measured. Checks, tests and Android run on Linux for every push; iOS
  builds run on demand or before a release.
- Live voice needs an OpenAI API key on each host and is billed per second of call. The client must
  run the live model's delegations through the gateway, or calls stall; that is the larger part of
  the voice work.
- Platform traps the spike found, each now a rule: a minifier that mis-binds shadowed names (lint
  against shadowing); Gradle's release bundle missing a stylesheet change (CI builds clean);
  iPadOS's WebView reporting a Mac (never detect the platform from the user agent); a silent
  microphone with no error (show a level and let the user pick the input); an Android release
  build refusing plain HTTP, which Xolo allows for LAN and Tailscale hosts (the app ships a network
  security config for it, and iOS needs the matching App Transport Security setting).
- Name clash: React Native's JavaScript engine is also called Hermes. Docs and code say "Hermes
  Agent" or "the host" for the server.
- The rules that made the Kotlin modules safe have to be restated for TypeScript: strict mode,
  errors that fail the build, one module that owns all traffic to a host (the cleartext policy
  depends on it), and secrets that never reach UI state or logs.
- On desktop that one module spans two processes. Hermes' CORS refuses the renderer's HTTP calls,
  so HTTP and secrets live in Electron's main process behind IPC; the gateway socket stays in the
  renderer, with custom headers added by main. Hermes Desktop is built the same way.
- Vendoring needs a little build configuration: Metro must resolve `./x.js` imports to `.ts`, and
  `exactOptionalPropertyTypes` stays off wherever the vendored sources are type-checked.

What changes once this is accepted (each is a follow-up PR, not part of this one):

- [ADR 0003](0003-generate-contract-from-pinned-spec.md) is superseded by an ADR that keeps the pin
  and replaces our code generator with vendoring Hermes' generated TypeScript.
- [ADR 0004](0004-native-sign-in-with-loopback-redirect.md) and
  [ADR 0002](0002-depend-on-hermes-only.md) stand. Xolo's own plugin grows: live voice providers,
  voice tools, calls, cards and artifacts (Conduit has these through its plugin) join push on the
  roadmap.
- Designs [0001](../design/0001-hermes-client.md) and [0002](../design/0002-device-data-and-first-app.md)
  are rewritten for TypeScript; `ARCHITECTURE.md`, `AGENTS.md`, `ROADMAP.md` and `README.md` are
  updated; Phase 0 is re-sliced (archive issues #1–#7 are paused, blocked by archive #22).
- `android/` and its Kotlin code are deleted. That work is given no weight in this decision.

## Alternatives

- **Stay native Android.** Best Android app, but no iPhone, iPad or desktop: users would fall back
  on the Hermes web app or Conduit, which is what this decision exists to avoid.
- **A native app per platform** (Kotlin, Swift, Electron). The best fit on each device, and three
  to four times the work for one maintainer.
- **Progressive Web App.** No store and instant updates, but Hermes refuses cross-origin browser
  clients and loopback sign-in, so it would have to be served from each host by a plugin (one
  install per host) or wait for Hermes to change. It needs HTTPS on every host, and on iOS it has no
  notification actions and no audio with the screen locked: live voice and answering approvals from
  a notification would fail where they matter most.
- **Flutter.** Mature, one engine everywhere and a strong desktop UI. We would write and maintain a
  Dart generator and a port of Hermes' client forever, and inline web content (`::preview` pages,
  artifacts) in a scrolling chat is weakest on Windows and Linux. The fallback if react-native-web
  in Electron fails the spike.
- **Compose Multiplatform (Kotlin).** Would have kept the Kotlin work, which carries no weight here.
  Its iOS UI is less mature than React Native's or Flutter's, and it has the same web-content gap
  as Flutter.
- **React Native for Windows and macOS instead of Electron.** More native on desktop, but no Linux,
  libraries lag the core, and WebRTC support is thin. The fallback for desktop if Electron disappoints.
- **A web app in a native shell** (Capacitor on mobile, Tauri on desktop). Web reuse like ours,
  but the Android web view's `https://localhost` origin is refused by Hermes, so networking moves
  into native plugins, and Linux's web view has weak WebRTC. The native layer stops being thin.
