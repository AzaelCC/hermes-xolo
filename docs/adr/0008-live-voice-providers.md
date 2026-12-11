# ADR 0008: Live voice providers are WebRTC sessions the host creates, behind one call client

- **Status:** Proposed
- **Date:** 2026-12-11

## Context

Hermes Agent's core serves one live voice provider, GPT-Live: the client posts a WebRTC offer to
`/api/audio/voice-live/session`, the host exchanges it with OpenAI using the key it holds, and the
answer comes back. Spike archive #22 proved it on every device
([ADR 0005](0005-one-typescript-app-expo-and-electron.md), Spike results item 6). Conduit offers
other providers through kaishi00's plugin, which [ADR 0002](0002-depend-on-hermes-only.md) rules
out, so any other provider goes through Xolo's own Hermes Agent plugin.

Two things were assumed before the spike, and both turned out wrong for Qwen:

- that Qwen's and Gemini's realtime APIs stream raw audio over a WebSocket, so that echo
  cancellation would need native audio work on each phone;
- that the plugin would turn the provider's function calls into delegations on the host.

GPT-Live's tool loop runs in the client, not on the host: the live model emits
`session.delegation.created`, and the client submits an ordinary Hermes turn (`prompt.submit` with
`surface: "voice-live"` and the recent spoken exchange as `voice_context`), then streams the reply
back with `session.commentary.append` (Hermes Desktop's `lib/voice-live.ts` and
`use-voice-live-conversation.ts`, `speech/voice/live.py`). The delegation loop is therefore
client code that any provider able to call a function can share.

### Spike results

Spike [#1](https://github.com/AzaelCC/hermes-xolo/issues/1), run on 2026-12-11 against a Hermes
Agent at the pinned commit `2e0157dd`, with a Qwen Cloud API key (Singapore region). The prototype is
on the branch `1-live-voice-providers-prototype`: a minimal Xolo plugin (`plugin/xolo`), one call
client with GPT-Live and Qwen behind an interface (`apps/app/src/voice`), a call screen, and two
harnesses (`spike-voice/`): an `aiortc` call that plays recorded questions, and a bridge that runs
its delegations through `@xolo/hermes-client`.

Devices: **macOS**, the Electron app on a MacBook Pro, on its built-in speakers; **Android**, a
Galaxy S23 (SM-S916B), development build, `react-native-webrtc` 155, on the loudspeaker; **iPad**,
not run (below). "Harness" means the `aiortc` call on the Mac, which has no microphone or speaker.

| # | Item | Harness | macOS | Android | iPad |
|---|---|---|---|---|---|
| 1 | Transport and key | **pass** | **pass** | **pass** | not run |
| 2 | Plugin API | **pass** | **pass** | **pass** | not run |
| 3 | Tool calls become delegations | **pass** | **pass** | **pass** | not run |
| 4 | Audio and echo cancellation | n/a | **pass** | **pass** | not run |
| 5 | One call client | n/a | **pass** (Qwen only) | **pass** (Qwen only) | not run |
| 6 | Locked screen | n/a | n/a | n/a | not run |
| 7 | Cost | see item 7 | see item 7 | see item 7 | n/a |
| 8 | Gemini, on paper | see item 8 | n/a | n/a | n/a |
| 9 | Qwen-Audio Live, added | **pass** | **pass** | not run | not run |

The iPad was not run, by the maintainer's decision: its audio path is the same
`react-native-webrtc` stack as Android's, and spike archive #22 already showed that it applies
Apple's voice processing (`PlayAndRecord` with the `VoiceChat` mode) to a WebRTC call with no code
of ours. Nothing in that path depends on the provider, because the audio is processed on the
device.

**1. Transport and key: pass.** Qwen-Omni-Realtime offers WebRTC, not only a WebSocket: `POST
{host}/api/v1/webrtc/realtime?model=…` with `Content-Type: application/sdp`, the key as a bearer
token, the offer as the body, and the answer as the response
([Qwen Cloud docs](https://docs.qwencloud.com/developer-guides/speech/realtime-multimodal-speech.md)).
A Qwen Cloud key works on `ap-southeast-1.maas.qwencloudapi.com`. It also works on
`dashscope-intl.aliyuncs.com` for the OpenAI-compatible and WebSocket APIs, but not for WebRTC,
which answers 404 there. So the client reaches Qwen exactly as it reaches GPT-Live: it posts its
offer to a route on the host, through `@xolo/hermes-client` (`HostApi.request`); the host exchanges
it with the key it holds; the media then flows between the device and Qwen over DTLS-SRTP. The key
never reaches the app. No rule in `AGENTS.md` changes: the signalling is traffic to the host and
goes through `@xolo/hermes-client`; the media goes to the provider, never to a host, and WebRTC
encrypts it, as it already does for GPT-Live. The offer posted through the host took 0.7–1.0 s.

The model was `qwen3.8-omni-flash-realtime`, the realtime model Qwen's docs say to use first: the
newest, with function calling, WebRTC and the most voices. The other realtime models the key can use
are `qwen3.5-omni-flash-realtime` and `qwen3.5-omni-plus-realtime`. The plus model's audio costs
about 18 and 33 times more, in and out, than 3.8 Flash's. Neither was tried in a call, so whether
plus transcribes or answers better is not known. The model is a host setting of the plugin.

Differences from GPT-Live, all handled in the provider's implementation:

- Qwen takes no session configuration with the offer. The client sends `session.update` (persona,
  voice, tools, transcription) on the data channel after `session.created`, and must not let the
  microphone be heard until `session.updated`. The plugin returns that `session.update` with the
  answer, so the persona and the tool stay on the host.
- Qwen opens its own data channel, `txt`, and listens only there: events sent on the client's
  `oai-events` channel are ignored. The client still creates `oai-events` so the offer carries a
  data-channel line.
- Short-lived keys exist (`POST /api/v1/tokens`, 1–1,800 s, inheriting the key's permissions), but
  WebRTC does not need them, and the docs do not say they work for realtime.

**2. Plugin API: pass, with notes.** A plugin serves HTTP routes from `dashboard/plugin_api.py`,
mounted at `/api/plugins/<name>/` on the gateway's private listener. They sit behind the same
credential check as core routes (401 without the deployment token, 200 with it), and the plugin
reads the provider key with `agent.secret_scope.get_secret`, scoped to the profile. Nothing in core
had to change. Notes:

- The route mechanism belongs to the dashboard, so the manifest needs a JavaScript `entry` and a
  tab even when the plugin has no UI; the prototype uses an empty bundle and a hidden tab.
- With `plugins.isolation: host`, plugin routes are forwarded with buffered responses and no
  WebSockets. A plain HTTP exchange is unaffected.
- A plugin WebSocket route must check credentials itself, and the only way today is core's private
  `hermes_cli.web_server_chat._ws_auth_ok`, which the bundled kanban plugin calls. Xolo's plugin
  must not use core internals, so a provider that needs a WebSocket through the host needs a
  public helper in core first. Qwen does not.
- The plugin does not need to reach the agent: delegations run in the client (item 3).

**3. Tool calls become delegations: pass.** The plugin declares one tool, `ask_hermes(request)`. When
Qwen calls it (`response.function_call_arguments.done`), the Qwen implementation reports a
delegation to the shared loop, which runs it with the same code GPT-Live's delegations use:
`prompt.submit` with `surface: "voice-live"` and `voice_context`, on a session of the host. When the
turn completes, the implementation sends the reply back as a `function_call_output` item and asks
for a response (`response.create`), and Qwen speaks it. Hermes' tools run as usual: one delegation
ran the `terminal` tool to read the clock. In a Spanish call, Qwen wrote the tool's request in
English, and Hermes still answered in Spanish, guided by `voice_context`.

Latency on the harness, from the end of the spoken question to the first audible word of the
answer: **12.8 s**. Of that, 1.8 s went from the end of the question to the tool call, 9.9 s to the
Hermes turn (with a terminal command) and 1.1 s from the result to Qwen's first word. With a
stand-in result returned after 1 s, the model's part was 1.3–1.5 s plus 1.0–1.1 s. Qwen said that it
was checking ("I'll check the computer's clock for you right now") while the tool call was in
flight, as the persona asks. On the two devices, the delegations' Hermes turns took about 4 s; the
end-to-end times were not kept, because the prototype's log lived only on the call screen.

One difference matters. GPT-Live speaks a delegation's reply while Hermes is still writing it, and
takes quiet progress (`session.thinking.append`) meanwhile. Qwen takes one result per function call.
Answered that way, Qwen speaks only once Hermes has finished, and stays quiet between "let me check"
and the answer. A second pattern, tried on the harness, avoids the silence. The tool is answered at
once ("Hermes has started on this; keep chatting, the result will come later"), so the conversation
goes on while Hermes works. When Hermes finishes, the client waits until Qwen is not responding,
adds the result as a `user` message item and asks for a response. In the test, the user asked
something else while Hermes worked, Qwen answered that, then brought up Hermes' result unprompted
("The clock shows Friday, December 11th…"), 6.5 s after it arrived, because it first finished the
reply under way. The same result added as a `system` item was ignored. Conduit's calls work the same
way, by its plugin's documentation: a job starts at once, and its outcome comes back as a user item
once the call is quiet. Hermes Desktop's GPT-Live calls do not need it, because they stream.

**4. Audio and echo cancellation: pass on macOS and Android.** Calls of two to six minutes on each
device's own speaker: in English on the Mac, in Spanish on the phone. Talking over the reply
interrupted it on both, and none of the reply's words showed up in the transcript of the user's
speech on either. What each platform needed:

- macOS: nothing beyond Chromium's WebRTC with `getUserMedia({ echoCancellation: true, … })`, as for
  GPT-Live. No AudioWorklet, because the app handles no raw audio.
- Android: `react-native-webrtc`'s built-in processing, plus the speakerphone switch spike archive
  #22 found (`AudioManager.setCommunicationDevice`, a few lines of Kotlin in an Expo module). No
  `VOICE_COMMUNICATION` source or `AcousticEchoCanceler` code of ours.
- iOS: nothing expected (see above); not run.

Also recorded, without pass or fail, from the maintainer's calls: the calls felt smooth; the
transcript of the user's speech was weaker than GPT-Live's (Qwen transcribes with a separate model,
`qwen3-asr-flash-realtime`, whose text its docs call "for reference only"); on the phone it stopped
for a while and came back; and the model's answers felt a little worse on the phone than on the
Mac. Spanish worked for listening and speaking on the harness and on the phone (Qwen's voices
include two Spanish ones, `Sonrisa` and `Bodega`). A Qwen session lasts at most 120 minutes.

**5. One call client: pass, with Qwen only run; GPT-Live type-checked only.** One client in
TypeScript, with the provider behind an interface:

```ts
interface LiveProvider {
  prepare(peer: RTCPeerConnection, sink: ProviderSink): void      // data channel(s), event mapping
  exchange(host: HostRequest, sdp: string): Promise<string>       // offer -> answer, via the host
  ready(): Promise<void>                                          // configured; the mic may be heard
  progress(delegationId: string, text: string): void              // quiet progress, where supported
  reply(delegationId: string, text: string, final: boolean): void // Hermes' reply, in parts
  hangUp(): void
}
// ProviderSink: transcript(speaker, text), delegation(id, request | null), error, closed
```

Shared: the peer and its WebRTC implementation (Chromium's or `react-native-webrtc`'s, passed in),
the microphone and its level meter, speaker routing, the transcript and the `voice_context` built
from it, the delegation loop over the gateway, and the call's lifecycle. Per provider: the route
that creates the session, which data channel carries events and how they read, what is sent once the
session exists, and how a reply goes back (GPT-Live: streamed `session.commentary.append` and
`session.thinking.append`; Qwen: a `function_call_output` at once, then the result as a user item
once the call is quiet, item 3). The prototype's Qwen implementation still sends the result as the
`function_call_output`; the async pattern was tried on the harness only. The GPT-Live implementation
was written and type-checked against Hermes Desktop's client, but not called in this spike, because
the test host had no OpenAI key. Spike archive #22 ran the same transport.

**6. Locked screen: not run.** No iPhone, and the iPad was not run. The prototype declares the
`audio` background mode on iOS. Spike archive #22 did not run this check either, so whether a WebRTC
call survives a locked screen on iOS is still open for every provider.

**7. Cost.** Qwen bills tokens, not time. Its price list for `qwen3.8-omni-flash-realtime`
(Singapore) is $0.23 per million text input tokens, $0.93 audio input, $0.70 text output and $1.87
audio output. Audio counts 7 tokens a second in and 12.5 out, and every response re-bills the
retained history as input, so a call costs more per minute the longer it runs. The account was on
the free tier (1 million tokens per model for 90 days), so there is no bill; the Qwen Cloud
console's usage log for the prototype's calls gives the tokens. It does not split audio from text,
so each cost below runs from "all text" to "all audio":

| Call | Length | Input tokens | Output tokens | Cost | Per minute |
|---|---|---|---|---|---|
| macOS, the maintainer's call | 374 s | 60,526 | 4,018 | $0.017–0.064 | $0.003–0.010 |
| Android, the maintainer's call | 162 s | 10,156 | 1,931 | $0.004–0.013 | $0.001–0.005 |
| Harness, four calls | 41–51 s each | 2,304–2,591 | 129–215 | $0.0006–0.003 each | $0.001–0.004 |

GPT-Live is $0.05 a minute of session time, whatever is said (the rate Hermes Agent's
`speech/voice/live.py` quotes from OpenAI's live guide, not checked against a bill in this spike).
At these lengths **Qwen costs a fifth to a fiftieth of GPT-Live per minute**, from the top of the
macOS call's range to the bottom of the others'. The re-billed history narrows the gap on long
calls: the six-minute call already used six times the tokens of the two-and-a-half-minute one.
Qwen-Audio Live, by contrast, bills by the second (item 9).
Two session attempts that sent their configuration on the wrong channel closed with HTTP 400 after
25 s and were not billed.

**8. Gemini, on paper.** From Google's Live API docs ([overview](https://ai.google.dev/gemini-api/docs/live),
[ephemeral tokens](https://ai.google.dev/gemini-api/docs/ephemeral-tokens),
[tools](https://ai.google.dev/gemini-api/docs/live-tools),
[sessions](https://ai.google.dev/gemini-api/docs/live-session),
[pricing](https://ai.google.dev/gemini-api/docs/pricing)), read on 2026-12-11:

- Transport: a WebSocket only (`BidiGenerateContent`). WebRTC is offered only through third parties
  (LiveKit, Pipecat, Agora and others).
- Tokens: ephemeral tokens minted with the API key (`POST /v1beta/auth_tokens`), one session each by
  default, one minute to start it and 30 minutes of use, and they can be locked to a model and a
  configuration. The client uses one in place of the key.
- Function calling: `toolCall` with `functionCalls` (`id`, `name`, `args`) in, `toolResponse` with
  `functionResponses` out. On `gemini-4-live` calls are non-blocking by default, so the model can
  keep talking while a function runs, and a response can be scheduled (`INTERRUPT`, `WHEN_IDLE`,
  `SILENT`).
- Audio: raw 16-bit PCM, 16 kHz in and 24 kHz out. The docs give no echo cancellation guidance.
- Sessions: 15 minutes for audio without context compression; connections last about 10 minutes and
  resume with a handle.
- Price: $3 per million audio tokens in and $12 out, which Google states as $0.005 and $0.018 a
  minute.

Against items 1–5:

- **1 differs.** With no WebRTC, either the client connects to Google directly with an ephemeral
  token the plugin mints, or the host proxies the audio over a plugin WebSocket. A direct
  connection does not go through `@xolo/hermes-client`, so the rule that all traffic to a host does
  would need an explicit exception for provider media.
- **2 differs** for the proxy: it needs the public WebSocket credential helper of item 2, and it
  does not work with `plugins.isolation: host`.
- **3 is the same as Qwen**, and better: non-blocking calls let the model talk while Hermes works.
- **4 differs, and is the risk the spike was asked to measure.** Raw PCM means the app captures and
  plays audio itself, so echo cancellation must come from `getUserMedia` plus an AudioWorklet on
  desktop, `AVAudioSession` in `VoiceChat` mode on iOS, and `VOICE_COMMUNICATION` with
  `AcousticEchoCanceler` on Android: native code in an Expo module on both phones.
- **5 keeps the same interface**, with a second transport implementation (a socket and an audio
  pipeline instead of a peer).

**9. Qwen-Audio Live, added at the maintainer's request: pass on the harness and macOS.** Qwen
Cloud's `qwen-audio-3.1-live` is a different product from the Omni models of items 1–7, called
"Qwen Omni" from here on. Its protocol is close to GPT-Live's
([Qwen Cloud docs](https://docs.qwencloud.com/developer-guides/speech/qwen-audio-live.md)):
`session.delegation.created` with a `summary` of the request, then `session.thinking.append` and
`session.commentary.append` from the client, so it keeps talking while Hermes works without the
user-item pattern of item 3. What differs from every other provider here:

- **The host must hold a connection for the whole call.** The session is created over a control
  WebSocket to `/api-ws/v1/live?model=qwen-audio-3.1-live` that carries the key: the client's offer
  goes in `session.update` (`transport: {type: "rtc", sdp}`), and the answer comes back in
  `session.updated`. Closing that socket ends the call (`connection_lost`), so the plugin's route
  answers with the SDP and keeps the socket open in a background task until the call closes. It is
  an outbound connection from the host, not a plugin WebSocket route, so item 2's credential helper
  is not needed. Whether it survives `plugins.isolation: host` was not tried.
- `session.update` must name a front model (`qwen-audio-3.1-realtime-flash` or
  `qwen-audio-4.0-realtime-preview`) and `delegation: {type: "client"}`, and every client event
  needs an `event_id`; otherwise Qwen answers `invalid_value`.
- Events come on the data channel the client creates, not on Qwen Omni's `txt`, though Qwen also
  opens `txt`; the first desktop calls missed every event for that reason. The same events also
  reach the host's control socket. The client's events are accepted on the data channel.
- Price: $0.000710 a second, about $0.043 a minute, billed for the whole session as GPT-Live is: no
  cheaper than GPT-Live, and several times Qwen Omni's cost (item 7).

On the harness, the request reached the client 1.5 s after the question. In the maintainer's
Spanish call on macOS (162 s, 160 s billed), the question about the time reached Hermes 0.8 s after
it was asked, and Hermes answered in 5.4 s. A request for a story took 17.4 s, during which Qwen
kept talking with the user, then told the story. Recorded without pass or fail: the voice was
acceptable, with GPT-Live slightly better; delays were on par with the others; two Spanish replies
were transcribed as Chinese, and the voice changed oddly when the language changed (the default
voices are Mandarin ones); Qwen at first said it could not check the time, until the persona said
the backend runs on the user's computer; and it retold the story in its own words instead of
reading what Hermes wrote. A persona that names the call's language and voice, and asks for text the
user requested to be read as written, may fix those three; that is left to the design.

Android was not run for item 9: the phone was not connected when the provider was added. It matters
more than the iPad gap, because the desktop calls missed every event until the client read its own
data channel, and `react-native-webrtc` may deliver a server's channels differently. The design
runs it before Qwen-Audio Live ships on Android.

## Decision

We serve live voice providers as WebRTC sessions that the host creates: GPT-Live from Hermes Agent's
core, and every other provider from a route in Xolo's plugin that exchanges the device's offer for
the provider's answer with the key the host holds, and returns the session configuration the client
sends once connected. Where a provider ties the session to a connection of the host's, as Qwen-Audio
Live does, the plugin holds that connection for the length of the call. Qwen Omni comes first, for
its cost; Qwen-Audio Live is a second Qwen provider behind the same interface. The client posts the
offer through `@xolo/hermes-client`; the media flows between the device and the provider over
WebRTC. One call client in `apps/app` drives every call, with the provider behind `LiveProvider`;
the delegation loop, which runs each of the live model's requests as a `voice-live` turn on the
gateway, is shared. A provider without WebRTC, Gemini today, is not added until it offers WebRTC or
a design takes on its audio pipeline and transport.

## Consequences

Easier:

- Qwen costs one small plugin route and one provider implementation; it needs none of the native
  audio work the spike was asked to measure.
- Echo cancellation, gain control and noise suppression come from each platform's WebRTC stack,
  the same for every provider.
- The provider key stays on the host, and the rule that traffic to a host goes through
  `@xolo/hermes-client` stands unchanged.
- The delegation loop is written once.

Harder, or newly required:

- Xolo's plugin exists from live voice onwards, so installing it on the host becomes part of using
  Qwen, and the app must say plainly when a provider's route or key is missing.
- Each provider's quirks live in its implementation (Qwen Omni's own `txt` channel, its
  `session.update` after connecting, its one-piece replies; Qwen-Audio Live's `event_id`s and its
  events on the client's channel), and each needs tests against recorded events.
- For Qwen-Audio Live the host keeps a connection open for each call, so a host restart ends the
  call, and the plugin must close the connection when the call ends.
- On Qwen, a delegation should be answered at once and its result added later as a user item
  (item 3), or a long Hermes turn is a silence after "let me check". The design settles when a late
  result may interrupt and how a result the call has moved past is phrased.
- Qwen's transcript of the user's speech is weaker than GPT-Live's; what the app shows from it is
  approximate.
- The locked-screen check (item 6) is still open, for every provider.
- Gemini, if wanted, needs its own design: an audio pipeline with echo cancellation on three
  platforms, and either a WebSocket helper in Hermes Agent's core or an exception to the
  host-traffic rule.

What changes once this is accepted: live voice moves ahead of push on the roadmap, as Phase 2, with
the Qwen route as the plugin's first feature; its design section and tasks are sliced from this ADR;
`docs/ARCHITECTURE.md` describes the shape above.

## Alternatives

- **The host proxies audio over a plugin WebSocket.** Works for any provider, but the host carries
  every call's audio, a plugin WebSocket needs a core internal for its credential check today, it
  does not work under `plugins.isolation: host`, and the app must capture and play raw audio with
  echo cancellation of its own on each platform. Not needed for Qwen; the option for a provider
  without WebRTC.
- **The app connects to the provider directly with a short-lived token the plugin mints.** Keeps
  audio off the host, but the provider connection does not go through `@xolo/hermes-client`, and
  WebSocket providers still need the native audio work. Qwen's WebRTC makes it unnecessary.
- **The host translates function calls into delegations.** Would let the client treat every
  provider as GPT-Live, but the host never sees the data channel of a WebRTC call. The translation
  belongs in the client's provider implementation, where it costs little.
- **GPT-Live only.** Simplest, but every host needs an OpenAI key and every call pays OpenAI's rate,
  while Qwen works on the same transport for one route.
