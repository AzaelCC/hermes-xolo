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
| [2. Push](#phase-2-push) | Not started | [Phase 2: Push](https://github.com/AzaelCC/hermes-xolo/issues?q=milestone%3A%22Phase%202%3A%20Push%22) |
| [3. Platform strengths](#phase-3-platform-strengths) | Not started | (not yet created) |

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

**Exit criteria.** Set by the Phase 1 PRD.

**Features.**

| Feature | PRD | Design | Issue |
|---|---|---|---|
| Publish Xolo as a public repository | n/a | n/a (repository work) | [AzaelCC/xolo-archive#89](https://github.com/AzaelCC/xolo-archive/issues/89), in the archive |

This feature's issues are in the private archive `AzaelCC/xolo-archive`, the repository as it was
before the move. They close there and do not move to this repository.

**Candidate features**, to be shaped in the PRD: the session list and history, streaming
transcript, rich content (Markdown with code, math, Mermaid and previews, in the Expo DOM
component the spike proved), attachments, steer, queue and stop, model switching,
approvals and clarify requests inline, and desktop layouts (sidebar, windows, keyboard shortcuts).

## Phase 2: Push

**Goal.** Know when Hermes Agent needs you without keeping the app open, and answer from the
notification.

**Candidate features:** Xolo's Hermes Agent plugin (v0), Xolo's push relay (v0), and notifications
with actions on each platform:

- iPhone and iPad: APNs through the relay (needs the Apple Developer Program).
- Android: FCM through the relay, and UnifiedPush straight from the host.
- Desktop: notifications from the running app, which stays in the menu bar or tray.

The shape is in [ARCHITECTURE.md › Push](ARCHITECTURE.md#push-phase-2).

## Phase 3: Platform strengths

**Goal.** Do what each platform does best.

**Candidate features:**

- Everywhere: live voice. GPT-Live through Hermes Agent's core, which the spike proved on every
  device, and Qwen Live and Gemini Live through Xolo's plugin. Spike [archive #51](https://github.com/AzaelCC/xolo-archive/issues/51) settles how the other
  providers connect (and whether one call client covers them all), what their audio costs on
  mobile, and whether live voice moves ahead of push as the plugin's first feature.
- iPhone and iPad: share extension, widgets, Live Activities, Shortcuts, CallKit for calls.
- Android: share target, Quick Settings tile, widgets, Material You, foldables, progress
  notifications.
- Desktop: menu bar or tray, a global shortcut, several windows.

## Later

Bots, rooms, kanban, cron, artifacts, Health Connect, Apple Watch, Wear OS, CarPlay, Android Auto.
Each becomes a phase or joins one when it is shaped.
