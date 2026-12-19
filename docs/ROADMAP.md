# Roadmap

Where Xolo is going, one phase at a time. Each phase has a goal, the exit criteria that end it, and
its features. Live progress is on GitHub: each phase is a milestone, each feature an issue whose
sub-issues are its tasks. This file holds no task lists and no task status; see
[WORKFLOW.md](WORKFLOW.md).

Changes to this file go through a PR the maintainer merges.

| Phase | Status | Milestone |
|---|---|---|
| [0. Foundation](#phase-0-foundation) | Done | [Phase 0: Foundation, in the archive](https://github.com/AzaelCC/xolo-archive/milestone/1) |
| [1. Chat](#phase-1-chat) | In progress | [Phase 1: Chat](https://github.com/AzaelCC/hermes-xolo/issues?q=milestone%3A%22Phase%201%3A%20Chat%22) |
| [2. Live voice](#phase-2-live-voice) | Not started | [Phase 2: Live voice](https://github.com/AzaelCC/hermes-xolo/issues?q=milestone%3A%22Phase%202%3A%20Live%20voice%22) |
| [3. Push](#phase-3-push) | Not started | [Phase 3: Push](https://github.com/AzaelCC/hermes-xolo/issues?q=milestone%3A%22Phase%203%3A%20Push%22) |
| [4. Platform strengths](#phase-4-platform-strengths) | Not started | (not yet created) |

## Phase 0: Foundation

**Goal.** The protocol, the connection, sign-in, storage and the build are right before features
pile on, proven by a thin app on every platform.

**Exit criteria.** Each one holds on iPhone or iPad, Android, Windows, macOS and Linux, against a
Hermes Agent at the pinned commit (design 0002 §9).

- The app can add a host, sign in through the browser and with a session token, list sessions,
  open one, send a message and watch the reply stream.
- Cutting the network in the middle of a reply (airplane mode on mobile, the network off on
  desktop) and restoring it recovers with no lost or duplicated text.
- Killing and reopening the app keeps the host signed in. On Linux without a keyring, the app
  instead says that sign-in will not survive a restart (design 0002 §4.2).
- The live test suite passes against a Hermes Agent at the pinned commit.
- CI is green and `ARCHITECTURE.md` describes what was built.

**Features.**

| Feature | PRD | Design | Issue |
|---|---|---|---|
| Platform spike: one TypeScript app | n/a | [ADR 0005](adr/0005-one-typescript-app-expo-and-electron.md) | [archive #22](https://github.com/AzaelCC/xolo-archive/issues/22) (done) |
| Workspace, vendored Hermes Agent client, CI | n/a | [ADR 0006](adr/0006-vendor-hermes-typescript.md) | [archive #28](https://github.com/AzaelCC/xolo-archive/issues/28) |
| Connect, sign in and stay connected | n/a | [0001](design/0001-hermes-client.md) | [archive #9](https://github.com/AzaelCC/xolo-archive/issues/9) |
| On-device data and the first end-to-end app | n/a | [0002](design/0002-device-data-and-first-app.md) | [archive #10](https://github.com/AzaelCC/xolo-archive/issues/10) |

## Phase 1: Chat

**Goal.** Chat with Hermes Agent on every platform as well as on any other client: fast, faithful
to what the gateway reports, and pleasant to read.

**Exit criteria.** From [PRD 0001](prd/0001-chat.md#acceptance). Each one holds on iPhone or iPad
(development build), Android, Windows, macOS and Linux, against a Hermes Agent at the pinned version
(v1.0.0, re-pinned in [#6](https://github.com/AzaelCC/hermes-xolo/issues/6)).

- The PRD's eight scenarios run end to end. On desktop, the one at the desk runs without the mouse.
- For each Phase 1 feature in the PRD's survey of reference clients, Xolo does what Hermes Desktop
  does, as well, within what the PRD's requirements and non-goals set for it.
- Every requirement of the PRD holds. The live suite covers approving, answering a question,
  steering, queueing, stopping, retrying, editing and resending, attaching, switching model and a
  reconnect mid-turn, and passes.
- A first pre-release is published from CI: desktop builds for macOS, Windows and Linux, and an
  Android APK. Each installs on a machine or phone that never had Xolo, and chats. iOS follows once
  the Apple Developer Program is revisited.
- CI is green, `ARCHITECTURE.md` describes what was built, and the PRD is marked Shipped.

**Features.**

| Feature | PRD | Design | Issue |
|---|---|---|---|
| Publish Xolo as a public repository | n/a | n/a (repository work) | [AzaelCC/xolo-archive#89](https://github.com/AzaelCC/xolo-archive/issues/89), in the archive |
| Design language and restyle | [0001](prd/0001-chat.md) R1–R7 | [0003](design/0003-design-language.md) | [#15](https://github.com/AzaelCC/hermes-xolo/issues/15), from spike [#3](https://github.com/AzaelCC/hermes-xolo/issues/3) |
| Session list and history, with an offline copy | [0001](prd/0001-chat.md) R8–R21 | [0004](design/0004-sessions-and-history.md) | [#16](https://github.com/AzaelCC/hermes-xolo/issues/16) |
| Rich transcript | [0001](prd/0001-chat.md) R22–R39, R61–R62 | [0005](design/0005-transcript.md) | [#17](https://github.com/AzaelCC/hermes-xolo/issues/17) |
| Approvals and questions inline | [0001](prd/0001-chat.md) R40–R45 | To come | [#18](https://github.com/AzaelCC/hermes-xolo/issues/18) |
| Composer: stop, steer, queue, model | [0001](prd/0001-chat.md) R46–R52 | To come | [#19](https://github.com/AzaelCC/hermes-xolo/issues/19) |
| Attachments | [0001](prd/0001-chat.md) R53–R57 | To come | [#20](https://github.com/AzaelCC/hermes-xolo/issues/20) |
| Desktop layout and keyboard | [0001](prd/0001-chat.md) R58–R60 | To come | [#21](https://github.com/AzaelCC/hermes-xolo/issues/21) |
| First pre-release | [0001](prd/0001-chat.md) R63–R64 | [0009](design/0009-first-pre-release.md) | [#22](https://github.com/AzaelCC/hermes-xolo/issues/22) |

The first row's issues are in the private archive `AzaelCC/xolo-archive`, the repository as it was
before the move. They close there and do not move to this repository.

The designs follow the PRD and the re-pin to Hermes Agent v1.0.0. Deferred from Phase 1 by the
PRD: several desktop windows (Phase 4), slash commands, a subagent panel and branching (Later).

## Phase 2: Live voice

**Goal.** Talk with Hermes Agent hands-free on every platform, with the provider the host offers.

**Candidate features:** Xolo's Hermes Agent plugin (v0), whose first route creates Qwen Omni
sessions, and one call client for GPT-Live (Hermes Agent's core) and Qwen Omni (the plugin), as
[ADR 0008](adr/0008-live-voice-providers.md) decides:

- Everywhere: a call on the device's own speaker, with interrupting, a microphone picker and a
  level meter, and Hermes doing the work the live model hands it.
- iPhone and iPad: the call goes on with the screen locked, which no spike has run yet.
- Gemini Live waits until it offers WebRTC or a design takes on its audio (ADR 0008).

Spike [#1](https://github.com/AzaelCC/hermes-xolo/issues/1) moved live voice ahead of push: Qwen
needs one small plugin route and none of the native audio work feared, and push still waits on the
open question below.

## Phase 3: Push

**Goal.** Know when Hermes Agent needs you without keeping the app open, and answer from the
notification.

**Candidate features:** push in Xolo's Hermes Agent plugin, Xolo's push relay (v0), and notifications
with actions on each platform:

- iPhone and iPad: APNs through the relay (needs the Apple Developer Program).
- Android: FCM through the relay, and UnifiedPush straight from the host.
- Desktop: notifications from the running app, which stays in the menu bar or tray.
- Everywhere: approve or answer from the notification, and a badge counting what waits on you.

The shape is in [ARCHITECTURE.md › Push](ARCHITECTURE.md#push-phase-3). Open before this phase is
shaped ([PRD 0001, open question 1](prd/0001-chat.md#open-questions)): Hermes Agent v1.0.0
installs the official `hermes-mobile-app-connector` plugin by default, which already pushes
through a relay the app pairs it with. The question is whether Xolo uses it, with a relay of its
own instead of a plugin of its own, and how that sits with
[ADR 0002](adr/0002-depend-on-hermes-only.md).

## Phase 4: Platform strengths

**Goal.** Do what each platform does best.

**Candidate features:**

- iPhone and Android: CallKit and its Android equivalent for live voice calls.
- Everywhere: reading replies aloud.
- iPhone and iPad: share extension, widgets, Live Activities, Shortcuts.
- iPad and Android with a keyboard: the desktop's shortcuts; two chats side by side.
- Android: share target, Quick Settings tile, widgets, Material You, foldables, progress
  notifications.
- Desktop: menu bar or tray, a global shortcut, several windows, a quick-ask window.

## Later

Bots, rooms, kanban, cron, artifacts, Health Connect, Apple Watch, Wear OS, CarPlay, Android Auto.
From the survey of reference clients in [PRD 0001](prd/0001-chat.md#appendix-reference-clients):

- Chat: slash commands and a command palette, `@` file references, a subagent panel, branching,
  usage and context meters, reactions, quoting and pinned replies, pinned and unread sessions, the
  turn's todo list, side questions and background tasks, exporting a chat, recording a video to
  attach, plugin cards drawn the plugin's way, and answering sudo, secret and password-manager
  prompts.
- Managing the host: profiles, models, providers and keys, skills, tools, MCP servers and plugins.
- The workspace: projects and worktrees, files, a terminal, review, and the agent's own screen and
  browser.
- Device data for the agent (calendar, reminders, health, contacts, location), which waits on
  Phase 3's question about the official connector.

Each becomes a phase or joins one when it is shaped.
