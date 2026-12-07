# Roadmap

Where Xolo is going, one phase at a time. Each phase has a goal, the exit criteria that end it, and
its features. Live progress is on GitHub: each phase is a milestone, each feature an issue whose
sub-issues are its tasks. This file holds no task lists and no task status; see
[WORKFLOW.md](WORKFLOW.md).

Changes to this file go through a PR the maintainer merges.

| Phase | Status | Milestone |
|---|---|---|
| [0. Foundation](#phase-0-foundation) | In progress | [Phase 0: Foundation](https://github.com/AzaelCC/xolo-archive/milestone/1) |
| [1. Chat](#phase-1-chat) | Not started | [Phase 1: Chat](https://github.com/AzaelCC/xolo-archive/milestone/2) |
| [2. Push](#phase-2-push) | Not started | [Phase 2: Push](https://github.com/AzaelCC/xolo-archive/milestone/3) |
| [3. Android strengths](#phase-3-android-strengths) | Not started | (not yet created) |

## Phase 0: Foundation

**Goal.** The protocol, the connection, sign-in, storage and the build are right before features
pile on, proven by a thin app on a real device.

**Exit criteria.**

- On a device against a Hermes at the pinned commit, the app can add a host, sign in through the
  browser and with a session token, list sessions, open one, send a message and watch the reply
  stream.
- Airplane mode on and off in the middle of a reply recovers with no lost or duplicated text.
- Killing and reopening the app keeps the host signed in.
- The live test suite passes against a Hermes at the pinned commit.
- CI is green and `ARCHITECTURE.md` describes what was built.

**Features.**

| Feature | PRD | Design | Issue |
|---|---|---|---|
| Repo, contract codegen, protocol layer, CI | n/a | [ARCHITECTURE.md](ARCHITECTURE.md) | Done before tracking started |
| Connect, sign in and stay connected | n/a | [0001](design/0001-hermes-client.md) | [#9](https://github.com/AzaelCC/xolo-archive/issues/9) |
| On-device data and the first end-to-end app | n/a | [0002](design/0002-device-data-and-first-app.md) | [#10](https://github.com/AzaelCC/xolo-archive/issues/10) |

## Phase 1: Chat

**Goal.** Chat with Hermes on Android as well as on any other client: fast, faithful to what the
gateway reports, and pleasant to read.

**Exit criteria.** Set by the Phase 1 PRD.

**Candidate features**, to be shaped in the PRD: the session list and history, streaming
transcript, Markdown with code and math, attachments, steer, queue and stop, model switching,
approvals and clarify requests inline.

## Phase 2: Push

**Goal.** Know when Hermes needs you without keeping the app open, and answer from the
notification.

**Candidate features:** Xolo's Hermes plugin (v0), Xolo's push relay (v0), notifications with
actions, UnifiedPush. The shape is in [ARCHITECTURE.md › Push](ARCHITECTURE.md#push-phase-2).

## Phase 3: Android strengths

**Goal.** Do what only an Android app can.

**Candidate features:** share target, Quick Settings tile, widgets, Material You, foldables,
progress notifications, one live voice provider.

## Later

Bots, rooms, kanban, cron, artifacts, Health Connect, Wear OS, Android Auto. Each becomes a phase
or joins one when it is shaped.
