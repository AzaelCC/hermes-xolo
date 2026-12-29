# Design 0005: Transcript

- **Status:** Accepted
- **Feature issue:** [#17](https://github.com/AzaelCC/hermes-xolo/issues/17)
- **PRD:** [0001](../prd/0001-chat.md), requirements R22–R39, R61–R62
- **Decisions:** [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md) (the transcript is
  one Expo DOM component), [ADR 0007](../adr/0007-styling-approach.md) (Tailwind on the tokens),
  [ADR 0011](../adr/0011-sandbox-preview-pages-and-load-host-files-through-the-trusted-runtime.md)
  (`::preview` pages and host files)
- **Mockups:** [`0005-transcript/`](0005-transcript/), chosen in two rounds with the maintainer and
  recorded on [#24](https://github.com/AzaelCC/hermes-xolo/issues/24)

Sections are numbered so tasks can point at them ("implement §4.2"). Once Implemented this document
is frozen; the current state of the system is in [ARCHITECTURE.md](../ARCHITECTURE.md).

## 1. Context and goals

Phase 0's transcript is plain React Native text: the user's messages and the reply as it streams
(design 0002 §7.6). Phase 1 makes it as capable as Hermes Desktop's for everything PRD 0001 covers.
This design says how a session's stored messages and live events become a list of items (§3, §4),
how that list crosses into the Expo DOM component that draws it (§5), how each item renders (§6),
the message actions (§7), how files on the host reach the transcript (§8), and the connection bar
(§9).

**Changed by spike [#193](https://github.com/AzaelCC/hermes-xolo/issues/193).** A turn's work leaves
the conversation: the running turn is told by an activity bar above the composer, and the rows,
delegated work and thinking of §6.8–§6.10 move into the steps, a sheet that the bar and the finished
turn's line open ([design 0003 §6.9](0003-design-language.md#69-the-transcript-dom-prototyped)). How
each of them looks is unchanged. §6.1, §6.8, §6.10 and §6.11 say what changes. The mockups of a
turn's work, and what is built today, still show it in the conversation.

It covers these requirements of [PRD 0001](../prd/0001-chat.md):

| Requirement | Where |
|---|---|
| R22 Markdown while streaming | §6.2 |
| R23 Code blocks | §6.3 |
| R24 Math | §6.2 |
| R25 Mermaid | §6.4 |
| R26 Images and files | §6.5, §8 |
| R27 Links | §6.6 |
| R28 `::preview` pages | §6.7, §8, ADR 0011 |
| R29 Tool rows and the line | §3.2, §4.2, §6.8 |
| R30 An opened tool row | §6.8 |
| R31 Delegated work | §3.2, §4.2, §6.9 |
| R32 Thinking | §3.2, §6.10 |
| R33 Order within a turn | §3.2, §4.2 |
| R34 The activity bar | §6.11 |
| R35 A failed turn | §4.3, §6.12 |
| R36 Following output, Jump to latest | §6.13 |
| R37 Copy | §7 |
| R38 Retry, edit and resend | §7 |
| R39 Plugin cards | §3.1, §6.14 |
| R61 The connection bar | §9 |
| R62 Nothing lost or doubled across a reconnect | §4.4, §13 |

It also meets R4–R7 inside the transcript (§10) and renders R17's 2,000-message session (§5.3).

**The two mockup rounds** ([`0005-transcript/`](0005-transcript/); the choices are recorded on #24
for [round 1](https://github.com/AzaelCC/hermes-xolo/issues/24#issuecomment-7603259856) and
[round 2](https://github.com/AzaelCC/hermes-xolo/issues/24#issuecomment-7607874522)):

- **The turn's work** ([`turn-work-desktop-light.png`](0005-transcript/turn-work-desktop-light.png),
  [`turn-work-phone-light.png`](0005-transcript/turn-work-phone-light.png)): one rail at the left
  carries the turn's work. A tool row opens in place on the rail, with no card. A finished turn's
  rows fold into one chip, "12 steps · 1 m 3 s". Delegated tasks are lines on the same rail. Images
  span the column, other files are cards with Open and Save, and a `::preview` page is framed with
  a title strip.
- **Message actions and the connection** ([`actions-desktop-light.png`](0005-transcript/actions-desktop-light.png),
  [`actions-phone-light.png`](0005-transcript/actions-phone-light.png)): the actions Hermes Desktop
  offers, each one standard host call. On desktop they show on hover or keyboard focus; on a phone
  the messages carry no buttons and a long press opens a sheet, so the chat reads like a
  conversation. Edit happens in place. A failed turn is a danger banner. Jump to latest is a round
  button. A plugin card is a hairline card naming its plugin. The connection bar is a strip under
  the top bar.

**Non-goals**, from the PRD: branching, reactions, read aloud, a subagent panel, plugin cards drawn
the plugin's way, pages that act. Hermes Desktop's picker for older versions of a reply is left out
too: it shows replies the host has already deleted, kept only in Desktop's memory.

## 2. Overview

```
 UI runtime (the app's JS; on desktop, the renderer)
   GatewayConnection ──events──▶ SessionStore ──────────────▶ TranscriptDom ('use dom')
        (design 0001 §6)          ├ TranscriptState (§3, §4)   React DOM: streamdown, Shiki,
   HistorySource (design 0004) ──▶├ actions: retry, edit (§7)  KaTeX, Mermaid, the virtual list
                                  └ feed: TranscriptFeed (§5.1) ◀── TranscriptHost callbacks (§5.2):
                                                                    open a link, copy, load a host
   ConnectionBar (§9), native ◀── ConnectionState               file, open a viewer, an action
 Trusted runtime (mobile: the same JS; desktop: Electron main)
   HostApi.request ◀── HostFiles (§8) ◀── loadHostFile, FileHandoff
```

- **The model is native-side and platform-free.** `TranscriptState` is built by pure functions in
  `apps/app/src/transcript/`: from the host's stored rows (§4.1), from live events (§4.2), and by
  merging a fresh snapshot after a reconnect (§4.4). They have no React and no DOM, so they are
  unit-tested with Vitest, and designs 0006 and 0007 extend them (§3.4).
- **The DOM component only draws.** It holds no protocol logic and never talks to the host. It
  receives the items as a feed of changes (§5.1) and asks the native side for everything else
  through function props (§5.2).
- **The host is the source of truth.** The model draws what the host reports. A sent message, a
  retry or an edit shows a marked optimistic state until the host answers (§7.3), and every
  reconnect ends with a repaint from `session.resume` (§4.4).

## 3. The transcript item model

`apps/app/src/transcript/model.ts`. Every field is plain JSON, because the items cross into the
DOM component (§5.1).

### 3.1 Items

```ts
export type TranscriptItem = UserItem | TurnItem | PluginCardItem | NoticeItem

export interface UserItem {
  kind: 'user'
  id: ItemId
  text: string
  rowId?: number            // the host's durable row id: retry and edit target it (§7.2)
  ordinal: number           // its place among the loaded user messages, from the window's anchor (design 0004 §8.3)
  at?: number               // epoch ms, when the host reports it
  status?: 'sending' | 'failed'   // a prompt the host has not admitted, or refused
  replacing?: boolean       // an edit or retry is replacing it (§7.3)
}

export interface TurnItem {
  kind: 'turn'
  id: ItemId
  turnId?: string           // message.start's turn_id
  state: 'running' | 'complete' | 'failed' | 'interrupted'
  parts: TurnPart[]         // in the order the host sent them (R33)
  startedAt?: number
  endedAt?: number
  at?: number               // a stored turn's time: its last reply row's timestamp (§4.1)
  status?: { kind: string; text: string }   // the latest status.update, until a newer step or part (§6.11)
  error?: TurnError         // state 'failed' (R35)
  rowIds: number[]          // the host rows this turn was read from
  replacing?: boolean
}

export interface TurnError {
  message: string           // the host's text, shown as is
  retryable?: boolean       // error_surface.retryable
}

export interface PluginCardItem {
  kind: 'pluginCard'
  id: ItemId
  pluginId: string
  cardId: string
  text: string
  at?: number
}

export interface NoticeItem {
  kind: 'notice'
  id: ItemId
  tone: 'info' | 'warning'
  text: string              // "Earlier messages were compacted.", "Xolo could not refresh this session."
}

export type ItemId = string
```

A plugin card is never part of a turn: the host writes it as a note row of its own
(`gateway/session_completion_notes.py`), so it is an item where it arrived (R39).

### 3.2 Turn parts

```ts
export type TurnPart = TextPart | ReasoningPart | ToolPart

export interface TextPart {
  kind: 'text'
  id: string
  segment: number           // message.delta's segment; interim text seals one (R33)
  text: string              // Markdown source
  streaming: boolean
}

export interface ReasoningPart {
  kind: 'reasoning'
  id: string
  text: string
  streaming: boolean
  startedAt?: number
  endedAt?: number
}

export interface ToolPart {
  kind: 'tool'
  id: string                // tool.start's tool_id; a stored row's tool_call_id
  name: string
  toolKind: ToolKind        // §6.8
  label?: string            // the host's ToolLabel text, for bridged calls
  context?: string          // the host's one-line preview of the arguments
  summary?: string          // tool.complete's summary
  args?: Record<string, unknown>
  argsText?: string
  output?: string           // result_text, when the host sent it (§6.8)
  diff?: string             // inline_diff
  imagePath?: string        // image_path, loaded through the host (§8)
  progress?: { message?: string; percent?: number }
  state: 'running' | 'done' | 'failed'
  startedAt?: number
  durationS?: number
  tasks?: DelegatedTask[]   // delegated work started by this call (R31)
}

export interface DelegatedTask {
  key: string               // subagent_id, else `${task_index}/${task_count}`
  goal: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'interrupted'
  summary?: string
  now?: string              // the latest tool_preview or text while it runs
  startedAt?: number        // when this device first saw it running; a running task's time counts from it
  durationS?: number
}

export type ToolKind = 'read' | 'search' | 'edit' | 'write' | 'run' | 'web' | 'delegate' | 'other'
```

### 3.3 Identity

Ids stay the same when the same thing is drawn again, so a repaint after a reconnect changes only
what changed, the list keeps its scroll position, and an opened row or fold stays open (§4.4,
§5.3). Stored rows carry no `turn_id`, and a message sent from this device has no row id until the
host answers, so ids cannot come from the rows alone:

- **A user message** gets its id once: `u:<rowId>` when it first appears from stored rows,
  `u:local:<n>` when it is sent from this device. `repaint` matches each rebuilt user message to the
  drawn one with the same `ordinal` (and the same text) and keeps the drawn id. A truncation keeps
  the ordinals of the messages before the cut, so their ids survive a retry or an edit.
- **A turn** is named after the user message it follows: `<user id>/turn/<n>`, counting from 0
  the turns between that message and the next (an automation turn can follow the user's). A turn
  before any user message is `start/turn/<n>`. A live turn and its stored rows get the same id.
  A page of history always starts at a user row (§11.1), so a turn is never drawn before the
  message it follows, and loading an earlier page never renames it.
- **Replaced items** give their ids up. When a retry or an edit starts (§7.3), every item after the
  target message is re-keyed `replaced:<id>`, so the new turn can take `<user id>/turn/0` even if
  its events arrive before `prompt.submit` answers. They are removed when it answers, and get
  their ids back if it fails.
- **A part** is named inside its turn: `<turn id>/text/<segment>`, `<turn id>/reasoning/<n>`, and a
  tool part `tool:<tool_id>`.
- **A plugin card** is `card:<card_id>`. A notice is `notice:<n>`, kept across repaints as in Phase 0.

### 3.4 How designs 0006 and 0007 extend it

The unions above are the single list of what a transcript can hold. A design that adds a kind:

1. adds its variant to `TranscriptItem` or `TurnPart` in `model.ts`;
2. adds its cases to the builders: `itemsFromHistory` (§4.1), `applyEvent` (§4.2) and `repaint`
   (§4.4);
3. adds its renderer. The renderers switch exhaustively on `kind` with an `assertNever` default,
   so a new kind fails the type-check until it is drawn.

What each one adds:

- **Design 0006** adds a `PromptPart` (an approval or question card) to `TurnPart`, at the place in
  the turn where the host asked, built from `approval.request`, `clarify.request` and
  `session.resume`'s `pending_approval` and `open_requests`. It replaces Phase 0's declined-prompt
  notice (design 0002 §7.7). R62 holds for it through §4.4: a prompt's identity is its
  `request_id`.
- **Design 0007** adds to `UserItem` (sent attachments, a steer's `displayKind`), adds a queued
  message as an item of its own, and owns the `interrupted` state's wording when the user stops a
  turn.

## 4. Building the model

### 4.1 From stored rows

```ts
export function itemsFromHistory(rows: readonly TranscriptMessage[], start: HistoryPosition): TranscriptItem[]
```

`TranscriptMessage` is the host's row as `session.resume` and `session.transcript` project it
(`tui_gateway/session_history.py`, `_history_to_messages`). The rows are read defensively, as Phase
0's are: an unknown role or a malformed row is skipped, never fatal.

| Row | Becomes |
|---|---|
| `role: 'user'` | A `UserItem`, with `row_id` and `timestamp` |
| `role: 'assistant'` | Parts of the current turn, starting one if the previous item is not a turn: a `ReasoningPart` from its `reasoning`, `reasoning_content` or `reasoning_details` sidecar (the first that yields text; the last is parsed as Hermes Desktop's `reasoningTextFromDetails` does), then a `TextPart` from its `text`; its `timestamp` is the turn's `at`, the time §7.1 shows where the turn was not seen running |
| `role: 'assistant'`, `display_kind: 'failed_turn'` | The current turn's `state: 'failed'` and `error.message` (`agent/turn_failure_copy.py`) |
| `role: 'tool'` | A `ToolPart` in the current turn: `tool_call_id`, `name`, `context`, `args`, `labels`. Done, since it is stored |
| A row whose `display_metadata.plugin_card` is an object | A `PluginCardItem` |
| `row_kind: 'compaction'` | A `NoticeItem`: "Earlier messages were compacted." |

A stored tool row carries no output: the host's projection keeps a call's result only for
`write_file`, `patch`, `skill_manage` and `clarify`. So a row from history opens to its arguments,
and to its diff for an edit; output shows only for calls this device saw run (§6.8). PRD R30 is
edited in this PR to say so.

`start` gives the ordinal of the first user row when the rows are a page that does not start at
the session's beginning (§11.1). Ordinals count from the history window's anchor, not from the
session's first message, so one can be negative (design 0004 §8.3). A message's place in the session,
`user.ordinal - firstOrdinal`, is known only once the window reaches the start (`hasEarlier` false).

### 4.2 From live events

```ts
export function applyEvent(state: TranscriptState, event: GatewayEvent, now: number): TranscriptState
```

`TranscriptState` is `{ items: readonly TranscriptItem[] }` plus the bookkeeping the events need
(the open turn, the open text segment). It returns the same object when an event changes nothing,
and otherwise shares every unchanged item, so the feed (§5.1) sends only what changed.

| Event | Effect |
|---|---|
| `message.start` | Opens a turn (`running`, `startedAt`), unless one with the same `turn_id` is open. A turn left open by a lost `message.complete` is closed first |
| `message.delta` | Appends to the open turn's text part for `segment`, dropping what `offset` says it already holds (Phase 0's `applyDelta`). A segment after a tool row starts a new text part after it |
| `message.interim` | Seals the segment: the next text starts a new part (R33) |
| `reasoning.delta`, `thinking.delta` | Appends to the open reasoning part, or starts one before the turn's next text (R32) |
| `reasoning.available` | Sets the turn's reasoning text when no delta streamed it |
| `tool.start` | Adds a `ToolPart` (`running`, `startedAt: now`) at the end of the turn; the same `tool_id` again updates it |
| `tool.progress` | Sets `progress` |
| `tool.complete` | Sets `summary`, `output` (`result_text`), `diff`, `imagePath`, `durationS`, and `state`: `failed` when the payload carries a non-empty `error`, as Hermes Desktop reads it (`lib/chat-messages/tool-parts.ts`), else `done` |
| `subagent.start`, `.progress`, `.tool`, `.thinking`, `.complete` | Updates the `DelegatedTask` with that key on the turn's running delegation call: the latest running `ToolPart` whose kind is `delegate`, else the latest running one |
| `status.update` | Sets the turn's `status`, which a newer tool part, or a new reasoning or text part, clears (§6.11) |
| `message.complete` | Replaces the turn's text with `text` when it carries one (the whole reply), closes reasoning and any running tool part, and sets `state` from `status`: `complete`, `failed` (with `error` or `failure_reason` and `error_surface`), or `interrupted` |
| `plugin.card` | Adds a `PluginCardItem` at the end; the same `card_id` again changes nothing |
| `error` with no open turn | Adds a warning `NoticeItem` with the host's `message` |
| `session.replay_gap` | No item: the store repaints (§4.4) |

Events of other sessions are ignored, as in Phase 0: the store applies only events whose
`session_id` is the open session's runtime id.

### 4.3 A failed turn

A turn fails in one of three ways, all shown the same (§6.12, R35):

1. `message.complete` with `status: 'error'`: the message is `error`, else `failure_reason`.
2. A stored `failed_turn` row (§4.1).
3. `session.resume` answers with an `inflight` turn that has an `error` (a failure the host kept for
   a client that was away).

What the host says is shown as it is. Xolo adds no explanation of its own, and a turn whose text
merely mentions an error is not failed: only these signals mark one.

### 4.4 After a reconnect: repaint and merge (R62)

The vendored client replays missed events by sequence number and never delivers one twice, and
`GatewayConnection` asks the store to resync after every reconnect (design 0001 §6.4). The store
calls `session.resume` and repaints:

```ts
export function repaint(state: TranscriptState, snapshot: SessionSnapshot): TranscriptState
```

1. **Stored rows are authoritative.** The items are rebuilt from the snapshot's rows with
   `itemsFromHistory`.
2. **Live details survive.** A stored row lacks what only live events carried: tool output,
   summaries, durations, delegated tasks, reasoning timings. For each rebuilt `ToolPart` whose id
   matches a part already drawn, those fields are copied over. The same holds for a turn's timings.
   Nothing is copied for a part the snapshot no longer has: it was truncated (§7) or never stored.
3. **The running turn continues.** When the snapshot says a turn is running (`running`,
   `inflight`), the open turn is kept with what has arrived, its text replaced by
   `inflight.assistant` when that is longer, and the events buffered during the call are applied
   if their `seq` is newer than the snapshot's.
4. **Unadmitted prompts stay.** Messages still `sending` or `failed` are kept after the stored
   rows, matched as in Phase 0 (`apps/app/src/state/session.ts`, `repaint`).
5. **A retry or edit in flight stays as it is.** While `prompt.submit` has not answered, `repaint`
   keeps the `replaced:` ids and the `replacing` mark of §7.3, even when the snapshot predates the
   truncation and still holds those rows, so no two items share an id.
6. **Ids keep their values:** `repaint` carries the drawn ids over by the rules of §3.3, matching
   user messages by ordinal and turns by the message they follow, so the DOM sees only changed
   items and the scroll position holds.

Why this gives R62:

- **Mid-reply:** deltas are deduplicated by `turn_id`, `segment` and `offset`, and
   `message.complete` replaces the text with the whole reply. Text is never doubled; a gap is
   filled by the completion or the snapshot.
- **Mid-tool-call:** tool events are keyed by `tool_id`, so a replayed `tool.start` updates the
   part and a missed `tool.complete` is settled by the snapshot's stored row or by the turn's
   `message.complete`.
- **With an approval waiting:** the prompt is keyed by its `request_id`, and the snapshot's
   `open_requests` re-delivers it (design 0006).
- **Longer than the host's grace:** replay is gone, but `session.resume` returns the stored rows,
   which are authoritative.

§13 tests each case against a run with no drop.

### 4.5 Running turns for the stall probe (#33)

The vendored channel keeps a stalled socket for one more probe while a turn runs
(`gateway-liveness-policy.ts`). `GatewayConnection` passes `workingSessionCount: () => 0` today,
because `@xolo/hermes-client` does not know which sessions are mid-turn. This design adds a method
next to `setShownSessions` (design 0001 §6.1):

```ts
setWorkingSessions(sessionIds: readonly string[]): void   // replace the runtime ids with a running turn
```

The connection copies and deduplicates the ids, and its channel's `workingSessionCount` returns
their number. The session store calls it whenever a turn starts or settles, and after every repaint
from `snapshot.running`. A method, not a `GatewayConnectionOptions` member: the connection is built
before any session store exists and outlives them, as with `setShownSessions`. Design 0001 is
Implemented and frozen, so `docs/ARCHITECTURE.md` records the change with the task that makes it.

## 5. The DOM boundary

### 5.1 TranscriptDom and its feed

`apps/app/src/transcript/dom/transcript-dom.tsx` is the Expo DOM component (`'use dom'`): one
WebView on iOS and Android, rendered in the page on desktop (ADR 0005, Spike results item 5).

```tsx
<TranscriptDom
  feed={feed}                  // TranscriptFeed: the changes since the last batch
  vars={cssVariables(theme)}   // design 0003 §5.4
  scheme={theme.scheme}
  native={Platform.OS !== 'web'}
  connected={connected}        // false: retry and edit are disabled, with the reason (R19)
  {...transcriptHost}          // TranscriptHost methods (§5.2)
/>
```

Expo marshals function props at the top level, so each `TranscriptHost` method is an individual
prop. [ADR 0012](../adr/0012-guard-expo-dom-transcript.md) describes the mobile startup and
navigation adapters.

Data props cross the WebView bridge as JSON on every change, so the items are not passed whole. A 2,000
message session would re-send megabytes for each streamed chunk. The store sends a feed:

```ts
export interface TranscriptFeed {
  seq: number                         // each batch is the previous seq + 1
  reset?: readonly TranscriptItem[]   // replace everything (on open, after a gap in seq)
  upsert?: readonly TranscriptItem[]  // new or changed items, by id
  remove?: readonly ItemId[]
  order?: readonly ItemId[]           // the full order, only when it changed
  hasEarlier?: boolean                // more history above (design 0004)
}
```

- The store compares the new items with the last ones by identity (§4.2 keeps unchanged items
  shared) and batches the changes at most once per animation frame. While a reply streams, a batch
  is one turn item.
- The DOM component applies batches in order. A batch whose `seq` is not the next one makes it
  call the `requestReset()` prop, and the next batch is a `reset`.
- On desktop the same feed is used. Passing the items whole would be cheap there, but one protocol
  keeps the two platforms the same.

### 5.2 TranscriptHost

The DOM component has no network, no storage and no secrets. What it needs from outside, it asks
for through function props, which Expo DOM components turn into asynchronous calls across the
bridge:

```ts
export interface TranscriptHost {
  requestReset(): Promise<void>
  firstPaint(): Promise<void>                                      // the first rows are on screen
  loadEarlier(): Promise<void>                                     // design 0004 pages history in
  openLink(url: string): Promise<void>                             // §6.6
  copy(text: string): Promise<void>
  loadHostFile(ref: HostFileRef): Promise<HostFileResult>          // §8
  handOffFile(ref: HostFileRef, mode: 'open' | 'save'): Promise<void>
  openViewer(view: ViewerContent): Promise<void>                   // §6.5, §6.4
  showMessageActions(itemId: ItemId, box: MessageBox | null): Promise<void> // touch: the sheet (§7.1)
  messageLifted(itemId: ItemId, box: MessageBox | null): Promise<void> // where it is now (§7.1)
  keyboardRoom(room: KeyboardRoom): Promise<void>                  // Android's keyboard (ADR 0016)
  retry(turnId: ItemId): Promise<ActionResult>                     // §7.2
  edit(userItemId: ItemId, text: string): Promise<ActionResult>
  announce(text: string): Promise<void>                            // R5 on mobile (§10)
}
export type HostFileRef =
  | { kind: 'path'; path: string; purpose: 'image' | 'file' | 'preview' }   // a host path, absolute or relative to the session's cwd
  | { kind: 'remoteImage'; url: string }                                    // an https image the host may proxy
export type HostFileResult =
  | { ok: true; dataUrl: string; name: string; mimeType: string; size: number }
  | { ok: false; reason: 'notFound' | 'tooLarge' | 'refused' | 'unsupported' | 'offline' | 'failed' }
export type ActionResult =
  | { ok: true }
  | { ok: false; message: string }
  | { ok: false; confirmTurns: number }   // a deep cut: the user must confirm this many turns (§7.3)
```

The document calls `firstPaint` once, after the frame that drew its first rows, or when the session
it was given has none. Until then the session screen covers it with placeholder rows (design 0003
§4.8, Loading), which fade out in `fast`. The screen stops waiting after 3 s, so a document that
never calls cannot hide the session.

Each callback validates its arguments on the native side as if they came from an untrusted page:
the WebView runs agent-written Markdown (§12).

### 5.3 Performance (R17)

R17's budget is no frame over 250 ms while a 2,000-message session opens and scrolls back to its
start. The spike's 500-message run kept its worst frame at 24–84 ms on every platform (ADR 0005,
Spike results item 5). What keeps 2,000 there:

- **A virtual list** (`@tanstack/react-virtual`) of top-level items. Rows are measured once and
  re-measured only when they change. The list starts at the bottom and keeps its anchor when
  earlier pages are prepended.
- **Rows render only when their item changes.** Items are compared by identity, rows are memoized
  on their item, and a streaming turn re-renders only itself.
- **Parsed Markdown is cached** per completed text part, by id and length. A streaming part is
  parsed at most once per frame (the feed's batching).
- **Heavy work waits until needed.** Shiki loads after first paint with a short list of grammars
  (§6.3). A Mermaid diagram renders when its row comes on screen and is cached by its source. Host
  images load when near the viewport, and are released when far from it.
- **What the history side provides** (design 0004): pages of about 100 stored rows, newest first,
  through `session.transcript` with a cursor, and the whole loaded window kept in memory, not
  re-read per frame. The model holds items for every loaded page; the DOM renders only what is
  near the viewport.

The R17 check is a scripted run on the maintainer's devices with a generated 2,000-message session
on the demo host, measured as in the spike (§12).

## 6. Rendering

The transcript follows design 0003 §6.9 and the mockups. Design 0003 §6.9's elements (bubbles, the
streamdown overrides, tool chips, the activity bar, the Thinking block) are built by this design's
tasks, together with the Tailwind stylesheet and its `@theme inline` block (design 0003 §5.4). This
section adds what §6.9 lacks.

### 6.1 Layout of a turn

As [`turn-work-desktop-light.png`](0005-transcript/turn-work-desktop-light.png) shows:

- The user's message is a bubble on the right (design 0003 §6.9).
- A turn's work sits in its steps (design 0003 §6.9), on **one rail**: a 2 dp `borderQuiet` line at
  the left edge of the column, with the tool rows, the Thinking block and delegated tasks to its
  right. Reply text sits on the canvas across the column, without the rail, so the answer stands
  apart from the work.
- Parts keep the host's order (R33): reply text in the conversation, the rest in the steps.
- In the conversation, a finished turn has one line above its first reply text, "12 steps · 1 m 3 s",
  which opens the steps. Failed steps, and cards that need an answer, show there where they happened.
- The activity bar (§6.11) stands above the composer while a turn runs.

### 6.2 Reply text (R22, R24)

Reply text renders with **streamdown** 2.7, which completes unfinished syntax while a reply streams
(an open code fence, half a table, an unclosed emphasis), so raw markup never shows. It renders
CommonMark with GitHub's tables, task lists, strikethrough and autolinks.

Math renders with `@streamdown/math` (KaTeX) and the delimiters Hermes Desktop enables: `$…$`
inline (`singleDollarTextMath`) and `$$…$$` on its own lines. KaTeX's fonts are inlined in the
stylesheet, since Metro bundles `katex.min.css` without the fonts it points to (ADR 0005, Spike
results item 5).

### 6.3 Code (R23)

Code blocks follow design 0003 §6.9: the language in the header with the copy and download buttons,
and the code scrolls sideways rather than wrapping. Inline code is monospace. Highlighting is `@streamdown/code`
(Shiki) with its default light and dark themes, loaded after first paint, for these languages:

`bash` (with `sh`, `shell`, `zsh`), `console`, `diff`, `json`, `jsonc`, `yaml`, `toml`, `ini`,
`markdown`, `html`, `xml`, `css`, `scss`, `javascript`, `typescript`, `jsx`, `tsx`, `python`,
`go`, `rust`, `java`, `kotlin`, `swift`, `c`, `cpp`, `csharp`, `ruby`, `php`, `sql`, `graphql`,
`dockerfile`, `makefile`, `lua`, `powershell`.

A block in another language shows plain, with its language still named. The full set made the
spike's bundle 13 MB; the list keeps it small, and adding a language is a one-line change.

### 6.4 Mermaid (R25)

A `mermaid` block renders with `pele` once the block is complete; while it streams, it shows as
code. The diagram is fitted to the column. Its header has Show source, Copy and Full screen; full
screen opens the viewer (§6.5) with zoom. A diagram that fails to render shows its source and the
error message in `small` `dangerText` under it, never a blank space.

### 6.5 Images and files (R26)

- **Markdown images** (`![alt](src)`) render across the column, at most their natural size:
  - a host path (absolute, `file:`, or relative to the session's `cwd`) loads through the host
    (§8);
  - an `https:` URL loads directly, and through the host's image proxy when the direct load fails
    (Hermes Desktop's `/api/media/proxy` fallback);
  - a `data:image/…` URL renders as is;
  - anything else renders as its alt text.
- **`MEDIA:` lines** (Hermes Desktop's grammar, `lib/chat-messages/parts.ts`): an image renders
  inline as above. Any other file is a card: `surfaceRaised`, a `borderSubtle` hairline, radius
  `chip`, its file glyph, its name in `small` 600 and its type and size in `caption`, then Open and
  Save as icon buttons. Open and Save hand the file to the platform (§8.2).
- **Full screen.** Tapping or clicking an image opens the viewer: a native full-screen modal that
  hosts a small DOM view (`ViewerDom`) with pinch and scroll zoom, its name and size, Save and
  Close. Mermaid diagrams open in the same viewer. Escape or the back gesture closes it.
- While loading, an image keeps a box of its known size (or 16:9) on `surfaceCode`. When it cannot
  load, the box says why in `caption` ("The host refused this file", "Too large to show").

### 6.6 Links (R27)

Every link is drawn by our own `a` component. Only `http:`, `https:` and `mailto:` links are links.
Clicking one calls `host.openLink(url)`, which checks the scheme again on the native side and opens
the system browser or mail app: `Linking.openURL` on mobile, and on desktop main's
`shell.openExternal`, through the IPC bridge. Any other scheme renders as plain text. The WebView
never navigates: its navigation handler refuses every URL but its own document.

### 6.7 `::preview` pages (R28)

`::preview{file="…"}` names an HTML file on the host, absolute or relative to the session's `cwd`
(as Hermes Desktop resolves it, `lib/local-preview.ts`). Once the reply is complete:

1. `host.loadHostFile({ kind: 'path', purpose: 'preview' })` reads it through the host (§8): at
   most 2 MB, and only `text/html`.
2. The page renders in an iframe with `sandbox="allow-scripts"` and no other token. It has an
   opaque origin: it cannot reach the app's document, storage or bridge, or other pages, and it
   cannot navigate, open windows or submit forms. On mobile the document comes from `srcdoc`. On
   desktop it cannot: a `srcdoc` frame inherits the app's Content-Security-Policy, whose
   `script-src 'self'` would stop the page's scripts. So main serves it instead, from a protocol of
   its own, `xolo-preview://frame/<random id>`, with no policy, as Hermes Desktop's frame has none.
   The renderer registers the page with main through the IPC bridge and receives the URL, which
   serves the page for as long as its frame or its full-screen view is open (a page may reload
   itself) and is released when both close.
3. The page has network access, as in Hermes Desktop: it can load libraries and data from the
   internet. Before its own markup, Xolo injects:
   - the theme prelude Hermes Desktop injects (its colours under friendly names, the scheme, the
     font, a transparent background);
   - a script that posts the content's height to the parent, tagged with a per-frame token;
   - a `window.hermes.send` that resolves `{ ok: false, error: 'Pages in Xolo cannot send messages.' }`,
     and the same answer for `data-hermes-send` clicks. The page is told it cannot (R28).
4. The frame spans the column, at most 960 px wide. Its height follows the page between 120 and
   1,200 px, starting at 280 (Hermes Desktop's values, `inline-preview-directive.tsx`).
5. A title strip above it shows the file's name, "Preview, sandboxed", and Full screen, which opens
   the page in a full-screen modal with the same sandbox, from the same `srcdoc` or the same
   registered URL.

The parent accepts only height messages with the frame's token and ignores everything else. A file
that is missing, too large or not HTML renders as a file card (§6.5). The decision and its
alternatives are ADR 0011.

### 6.8 Tool rows and the line (R29, R30)

- **A row** is design 0003 §6.9's tool chip, on the rail: the glyph for its `toolKind`, then one
  line in `small` `textSecondary`: the host's `summary` when done, else its `label` or `context`,
  else the tool's name. While running, a spinner replaces the glyph and the elapsed time follows
  ("Running the upload test · 12 s"). A failed row says "failed" and its glyph is `dangerText`.
  Only a row the host reported as failed looks like an error.
- **The kind** comes from the tool's name, through one table in `apps/app/src/transcript/tool-kind.ts`
  (`read_file` is `read`, `terminal` is `run`, `delegate_task` is `delegate`, and so on), falling
  back to `other`.
- **Opened**, in place on the rail and without a card ([`turn-work-desktop-light.png`](0005-transcript/turn-work-desktop-light.png)):
  - **The arguments**: a run command as `$ command` in a code block; other calls as their
    arguments, pretty-printed JSON in a code block.
  - **A diff** (`inline_diff`, or the stored content of an edit) in a code block with removed lines
    on `diffRemovedSurface` with a `−`, and added lines on `diffAddedSurface` with a `+`. The sign is
    the marker; the colour only helps.
  - **The output** (`result_text`) in a code block, cut at 12 lines with a fade, then "Show all
    214 lines" and Copy. Show all opens the rest in place, up to 2,000 lines, beyond which the
    rest is copied, not drawn.
  - **No output kept**: a row from history (§4.1) says "Output isn't kept in the session's history"
    in `caption` `textTertiary` under its arguments.
  - **An image** (`image_path`) renders as §6.5.
- **The line.** Once a turn ends, one line stands for its rows: "12 steps · 1 m 3 s" (the count of
  tool rows and the turn's length), with a chevron. It opens the steps, where each row opens in turn.
  A turn with thinking and no tool rows says "Thought for 4 s". A failed turn has the line too, and
  its banner (§6.12) and failed rows stay in the conversation.

New colour roles for diffs, added to design 0003 §4.2 and §4.3 in this PR:

| Role | Light | Dark |
|---|---|---|
| `diffAddedSurface`, `diffAddedText` | `#E3F0E5`, `#2D6A3A` | `#16261A`, `#8FD19E` |
| `diffRemovedSurface`, `diffRemovedText` | `#F8EAE7`, `#A3392B` | `#2A1916`, `#F0A496` |

The removed pair reuses the danger values. Contrast: `diffAddedText` on its surface 5.52 (light)
and 8.88 (dark); `textPrimary` on it 14.39 and 13.30; `focusRing` on it 4.66 and 7.91.

### 6.9 Delegated work (R31)

A delegation call's row reads "Delegating 2 tasks · 1 of 2 done". Its tasks are lines under it on
the same rail, indented: a check, a spinner or a failure glyph, the goal in `small` 600, then in
`caption` `textTertiary` the status, the time, and the summary when done or what it is doing now
while running. They show while the call runs and when its row is opened. A subagent panel is a
non-goal.

### 6.10 Thinking (R32)

Design 0003 §6.9's Thinking block, on the rail in the steps, in its order among the rows. Open while
it streams; it folds once the reply text starts and then reads "Thought for 4 s"; it opens again on
a tap or click. Its text renders as Markdown in `small` `textSecondary`.

### 6.11 The activity bar (R34)

Design 0003 §6.9's activity bar: the fret, what the agent is doing now and the time. The label shows
the agent's most recent activity. It is the host's status ("Compacting") while that is the newest
thing that happened: it gives way as soon as a newer step starts, or thinking or writing begins to
arrive, and a later status takes over again. Else it is the running row's line (§6.8), else
"Thinking" or "Writing" by the part that is arriving, else "Working". The time is the client's,
counted from `message.start`, or from the snapshot's `turn_started_at` after a reconnect. It has the
`status` role and is not announced on every tick (§10).

### 6.12 A failed turn (R35)

Design 0003 §6.7's danger banner, at the end of the turn: "The turn failed." in `dangerText` 600,
then the host's message in `small` `textPrimary`; under it, Retry (`secondary`, §7.2) and Copy error
(a quiet button). It has the `alert` role, so it is announced. What the turn did before it failed is
in its steps (§6.8).

### 6.13 Following output and Jump to latest (R36)

- At the bottom (within 48 px of it), the list follows new output, keeping its last line in view.
- Scrolled up, it stays where the user is: an item that grows below does not move the view.
- Scrolled up, a round button with a down arrow appears centred above the composer, 40 dp, on
  `surfaceRaised` with the `overlay` elevation. It scrolls to the bottom and resumes following. Its
  accessible name is "Jump to latest".
- Opening a session starts at the bottom. Sending a message scrolls to the bottom.

### 6.14 Plugin cards (R39)

A hairline card where the card arrived: `surfaceRaised`, a `borderSubtle` hairline, radius `chip`,
at most 520 dp wide. A caption line names it: the plugin glyph, the plugin's id in 600, "plugin
card" and the time. Then the card's text in `small`, as plain text, not Markdown. Naming the plugin
keeps a plugin's words apart from the agent's and from Xolo's own notices. A card's `directive` (the
richer form) is ignored.

### 6.15 Notices

Design 0003 §6.9's notice, centred in `small` `textSecondary`: compaction, a failed refresh, an
error the host sent outside a turn.

## 7. Message actions (R37, R38)

Xolo offers the actions Hermes Desktop offers, minus those the PRD leaves for later, so each is one
standard host call: Hermes Desktop's `AssistantActionBar` (`components/assistant-ui/thread/assistant-message.tsx`),
its user message (`user-message.tsx`) and its rewind (`app/session/hooks/use-prompt-actions/rewind.ts`).

### 7.1 Where they are

([`actions-desktop-light.png`](0005-transcript/actions-desktop-light.png),
[`actions-phone-light.png`](0005-transcript/actions-phone-light.png))

- **Desktop:** a row under each message, shown on hover or keyboard focus within the message, and
  kept in the layout when hidden, so nothing shifts. Under a reply, at the right: its time, Copy,
  Retry. Under the user's message, at the right: its time, Copy, Edit. Icon buttons 28 dp, glyphs in
  `textTertiary`, each with a tooltip and an accessible name.
- **Touch (phones and tablets):** no buttons on the messages. A long press (500 ms) on a message
  calls `host.showMessageActions(itemId)`, which opens design 0003 §6.8's sheet, titled "Your
  message · 12:43" or "Reply · 12:45 · 19 s": Copy and Edit, or Copy and Retry. The message is
  lifted above the scrim while the sheet is open: it is the one the transcript draws, seen through a
  hole in the native scrim, with a reply's text lifted and its failed tool rows, the only
  ones in the conversation, dimmed unless they sit between the text. A message the sheet would cover rises only as far as clears it, and a taller
  one until its top reaches the transcript's; none moves down. The native side owns that movement:
  one animated value, the sheet's, raises the transcript's view and the hole together, both ways, so
  neither lags the other and the document is never scrolled or transformed. The sheet therefore
  waits until the document has said where the message is and the sheet's final place is known, and
  puts the keyboard away first. A long press on selected text keeps the
  platform's selection menu. Where nothing hovers, the hold that would start a selection is the
  sheet's, so bubble and reply text cannot be selected in place (decided on #104); code and tool
  output can, and a "Select text" item for the sheet follows in #194.
- **Which applies** is read inside the DOM component from the `(hover: hover)` media query, kept
  live with its change listener, never from the user agent (AGENTS.md): an iPad with a trackpad
  shows the hover row, a desktop with a touch screen still shows it, and a long press opens the
  sheet wherever a touch arrives.
- **Screen readers** get the same actions without a long press: each message ends with a visually
  hidden "Message actions" button that opens the sheet, and on desktop the row's buttons are in the
  tab order (§10).
- **Branch in new chat** (`session.branch`) is left for later, as the PRD says. The row and the sheet
  leave room for it.

### 7.2 What they do

- **Copy** puts the source on the clipboard (`host.copy`: `expo-clipboard` on mobile,
  `navigator.clipboard` on desktop): for a reply, the Markdown of its text parts, joined, without
  its tool rows or reasoning; for the user's message, its text.
- **Retry** sends the turn's user message again in its place. **Edit** opens the user's message in
  place as a text field with Cancel and Send, and Send sends the new text in its place. Both are
  one `prompt.submit` on the runtime session id:

  ```ts
  {
    session_id, text,
    truncate_before_row_id: user.rowId,          // else truncate_before_user_ordinal: sessionOrdinal
    confirm_truncate: true,
    confirm_empty_truncate: user.rowId !== undefined || sessionOrdinal === 0 || undefined,
    confirm_deep_truncate: turnsAfter > 0 || undefined,
    rebind_survivor_row_ids: drawnRowIds,        // every row id the transcript holds
  }
  ```

  The host drops that user message and everything after it, then runs the new prompt
  (`PromptSubmitParams` in the vendored contract). The flags are Hermes Desktop's
  (`truncateSubmitParams` and `runRewindSubmit` in `rewind.ts`):
  - `turnsAfter` is the number of the session's user messages after the target. A cut that drops
    any of them needs `confirm_deep_truncate`, the same condition that shows the dialog below.
  - A cut back to the session's first message leaves an empty history, which the host also gates
    behind `confirm_empty_truncate`. With a row id the host ignores the flag when the history
    before the cut is not empty, so Xolo sends it whenever it targets a row id, as Desktop does.
  - `sessionOrdinal` is `user.ordinal - firstOrdinal`, the message's place in the whole session,
    which the host's `truncate_before_user_ordinal` counts from. It is known only when the history
    window reaches the session's start (design 0004 §8.3). A user message without a row id in a
    window that does not is not retried or edited: the actions are disabled with the reason "Load
    the whole session to change this message", and scrolling to the start enables them.
  - `rebind_survivor_row_ids` makes the host answer with `survivor_row_id_map`, old row id to new
    (`tui_gateway/methods_prompt.py`); without it the host answers only the user rows' new ids.
- **On every turn**, as in Hermes Desktop. When more than one turn would go, Send or Retry first
  asks, in design 0003 §6.8's dialog: "Replace 3 turns?", "Sending this edit removes this turn and
  the 2 after it from the session, on Studio Mac too. This can't be undone.", Cancel and "Replace
  and send". In place, the edit field says how many turns will go before the user presses Send. PRD
  R38 is edited in this PR from "the last turn" to every turn, as the maintainer decided on
  [#24](https://github.com/AzaelCC/hermes-xolo/issues/24#issuecomment-7607874522).
- **Not while a turn runs.** Retry and Edit are disabled while the session has a running turn, with
  the reason "Wait for the reply to finish, or stop it", and while not connected, with the reason
  the connection bar gives (R19). Copy always works.
- Escape cancels an edit (R60); Mod+Enter or Enter sends it, as in the composer (design 0007).

### 7.3 While the host answers

1. The replaced items are marked `replacing`, re-keyed `replaced:<id>` (§3.3) and drawn at reduced
   opacity. The edited message keeps its id and shows its new text, marked as sending. The new
   turn's events may arrive before the answer; they build the new turn after the message, as
   usual.
2. When `prompt.submit` answers, the replaced items are removed and `survivor_row_id_map` rebinds
   the `rowId` of each item that stays, so the next retry or edit targets the right rows; an entry
   of `null` drops that item's row id. Item ids do not change (§3.3). The host usually keeps the
   rows before the cut as they were, but rewrites them when the history diverged, so the map is
   always applied. The new turn streams in as usual.
3. When it fails, everything returns as it was and the reason shows in a danger banner under the
   message. Two refusals are handled: a deep truncation the host counts differently asks the
   confirmation, then sends once more with `confirm_deep_truncate`; a stale row id (the session
   changed elsewhere) resyncs the session and says "The session changed. Try again."

## 8. Files on the host (R26, R28)

All traffic to a host goes through `@xolo/hermes-client` (AGENTS.md). Images, `MEDIA:` files and
`::preview` pages live on the host's disk, so the transcript loads them through the trusted runtime
(ADR 0011).

### 8.1 HostFiles

`packages/hermes-client/src/host-files.ts`, platform-free, built on `HostApi.request` (design 0001
§5.1), so on desktop it runs in main and the bearer never reaches the renderer:

```ts
export interface HostFiles {
  image(path: string): Promise<HostFileResult>         // GET /api/media?path=: images in the host's media roots, ≤ 25 MB
  file(path: string): Promise<HostFileResult>          // GET /api/files/read?path=: any readable file, ≤ 100 MB
  proxiedImage(url: string): Promise<HostFileResult>   // GET /api/media/proxy?url=: allowlisted image CDNs
}
// §5.2's HostFileResult: the data URL, name, type and size, or the reason it did not load.
export function resolveHostPath(path: string, cwd?: string): string
```

- `image` is tried first for an image; when the host refuses it (outside its media roots, or a type
  the media route does not allow), `file` is tried. That is Hermes Desktop's order for a remote
  gateway (`lib/media.ts`).
- A relative path is joined to the session's `cwd` (`SessionLiveInfo.cwd`) before the call: the
  host requires absolute paths unless it has a locked root (`hermes_cli/web_server_files.py`).
  `resolveHostPath` is that join, and it also reads a `file:` URL as the path it names, as Hermes
  Desktop does (`apps/shared/src/file-url.ts`).
- The host's answers map to `HostFileResult` reasons: 404 `notFound`, 413 `tooLarge`, 403
  `refused`, 415 `unsupported`, not connected `offline`, anything else `failed`. A failure is a
  result, not a thrown error, so the transcript can say why and the result crosses IPC as is.
- On desktop, main serves `HostFiles` beside `HostApi` on the same invoke channel
  (`serveHostFiles`, `createHostFilesProxy`), and checks every argument as if it came from an
  untrusted page. The renderer receives data URLs only.
- Xolo's own limits, under the host's: an inline image at most 10 MB, a preview page at most 2 MB.
  A larger image shows as a file card.
- Results are cached in memory per `HostFiles`, by path, up to 64 MB of file bytes (their base64
  data URLs are about a third larger), least recently used first. The app builds one per session;
  the desktop route keeps one per host, which all of its sessions share, since a path is absolute
  and a host's files are the same for every session. Nothing is written to disk except by Open and
  Save.

### 8.2 FileHandoff

Open and Save hand a file to the platform, through an adapter of the app (design 0002 §7.2):

| | Mobile | Desktop |
|---|---|---|
| Open | Writes it to the cache directory (`expo-file-system`) and opens the share sheet (`expo-sharing`), where the system offers apps that open it | Main reads it with `HostFiles.file`, writes it to a temporary file and opens it with `shell.openPath` |
| Save | The share sheet, which offers Save to Files or Downloads | Main shows a save dialog and writes it there |

Temporary files are deleted when the app starts.

## 9. The connection bar (R61)

A native component of the session screen, between the top bar and the transcript, in the layout
flow: it pushes the transcript down and never covers it. It is design 0003 §6.7's banner, full
width with no radius, a `borderSubtle` line under it
([`actions-desktop-light.png`](0005-transcript/actions-desktop-light.png)).

| State | Shown when | Tone | Text | Action |
|---|---|---|---|---|
| Connecting | `connecting` before the session first loaded, after 1 s | info, with a spinner | "Connecting to Studio Mac…" | |
| Reconnecting | `waiting`, or `connecting` after a drop | warning | "Can't reach Studio Mac. Retrying in 8 s." | Retry now: `wake()` |
| Offline | The platform reports no network (`expo-network`, `navigator.onLine`) | warning | "Offline. Showing the copy saved at 12:40." (design 0004's offline copy) | |
| Sign-in needed | `signInRequired` | danger | "Studio Mac needs you to sign in again." | Sign in: the host's sign-in screen |

- The host's display name fills the text. The countdown updates each second from `retryInMs`.
- `open` hides the bar. So do `idle` and `stopped` when the screen has not asked to connect.
- It is a polite live region (`status`), except sign-in needed, which is `alert`.
- While it shows, actions that need the host are disabled with the bar's text as their reason (R19).

## 10. Accessibility

- **R5, screen readers.** The transcript has the `log` role. A reply is announced once complete,
  not chunk by chunk: on `message.complete` the DOM component takes the reply's plain text. On
  desktop it puts it into a visually hidden polite live region. On mobile it calls `host.announce`
  instead, which uses `AccessibilityInfo.announceForAccessibility`, because a WebView's live regions
  are not reliably spoken, and where they are (TalkBack on Android), using both speaks the reply
  twice. Tool rows are buttons with `aria-expanded`; the activity bar has the `status` role and
  its seconds do not announce; a failed turn's banner is `alert`.
- **R6, keyboard on desktop.** Every control in the transcript is a `button` or an `a`, in visual
  order, with design 0003 §7.4's focus ring. Focus inside a message shows its action row. Page Up
  and Page Down scroll the transcript (R59). In the edit field, Escape cancels.
- **R4, text size.** The transcript sizes type in `rem` from design 0003 §7.2's root size, and
  spacing in px. Code blocks and the output scroll sideways rather than overflow. The mockups'
  phone layout holds at 200%: chips wrap their line, and the action sheet scrolls.
- **R7, motion.** Design 0003 §7.5: no streaming fade, no spinner rotation and no smooth scroll
  under reduce motion; Jump to latest jumps.
- **Contrast (R3).** The new diff roles meet §6.8's ratios. Everything else uses design 0003's
  pairs.

## 11. Boundaries with other designs

### 11.1 Design 0004: sessions and history

Design 0004 fetches, pages and stores a session's history in the shape the host returns it; this
design turns it into items. What this design needs from it:

```ts
export interface HistorySource {
  rows: readonly TranscriptMessage[]   // the loaded window, oldest first; it starts at a user row
  firstOrdinal: number                 // the first user row's ordinal, counted from the window's anchor (design 0004 §8.3)
  hasEarlier: boolean
  loadEarlier(): Promise<void>         // the next page above, about 100 rows (§5.3)
  savedAt?: number                     // when the offline copy was saved, while it is shown
}
```

Each page it hands over starts at a user row, or at the session's first row: a page cut between a
user row and the rows after it would draw a turn before the message it follows, and rename it when
the earlier page loads (§3.3). The host does not page that way: `session.transcript` pages by
`cursor` and `limit`, so a page can start anywhere, and one long turn can fill a page with no user
row. So the source holds back the rows above a page's first user row until the earlier page
arrives, and keeps loading while a page has no user row at all. The offline copy stores rows, not items: items are rebuilt from it with `itemsFromHistory`, so a
change to the item model needs no migration of stored data. Live-only details (§4.4) are not in the
offline copy.

### 11.2 Design 0006: approvals and questions

Adds `PromptPart` (§3.4). The card renders in the conversation where the turn stopped, and the
activity bar says "Waiting for your approval".

### 11.3 Design 0007: composer and attachments

Owns the composer, the draft, stopping a turn, steering and queueing, and sending attachments; it
adds to the model as §3.4 says. Edit in place (§7.2) is not the composer: it does not touch the
session's draft (R20).

### 11.4 Design 0008: desktop layout and keyboard

Owns the window's layout and the shortcut table (R58–R60). This design's keys are Page Up and Page
Down in the transcript and Escape in the edit field.

## 12. Security and privacy

- **The transcript runs agent-written content.** Markdown and Mermaid come from the model, so the
  DOM component is treated as untrusted. It holds no secret: no token, ticket or header value
  crosses into it, as in design 0003 §9. It cannot reach the host: it has no `fetch` to it, and
  every request goes through `TranscriptHost`, whose native side validates each argument (§5.2).
- **Links** (R27) open only for `http:`, `https:` and `mailto:`, checked in the DOM and again
  natively. The WebView refuses every navigation away from its document.
- **Host files** load through `HostFiles` in the trusted runtime with the host's own rules: the
  host's managed-file policy, sensitive-path denylist and size caps apply (`hermes_cli/web_routers/files.py`).
  The DOM component receives data URLs, never a URL with a token in it.
- **`::preview` pages** (R28) run in an opaque-origin sandbox (§6.7, ADR 0011). They have network
  access, as in Hermes Desktop: a page can load scripts and data from the internet and send
  requests on the device's network, the host included, but never with the user's sign-in, which
  stays in the trusted runtime and is not a cookie the page could ride on. Loading from a server
  reveals the device's address to it; so does a Markdown image from an `https:` URL.
- **Desktop CSP.** The app's Content-Security-Policy (`apps/desktop/src/app-protocol.ts`) gains
  `https:` in `img-src` and `frame-src xolo-preview:`. Nothing else changes: preview pages carry
  their own policy on their own protocol (§6.7).
- **What is logged:** nothing of the transcript's content. Errors name the event type and the
  reason, never text, arguments, output or paths.

## 13. Testing

1. **The model** (Vitest, `apps/app/src/transcript/`): `itemsFromHistory` for every row kind of
   §4.1, from rows in `_history_to_messages`'s shape and, once the live task has recorded them,
   from rows recorded on the live host; `applyEvent` for every event of §4.2, including
   duplicates, out-of-order deltas and a lost `message.complete`; `repaint`'s merge rules.
2. **R62, a run with a drop equals a run without.** For each case (a drop mid-reply, between
   `tool.start` and `tool.complete`, during a delegation, with an approval waiting, and longer than
   the host's grace), the scripted gateway of `@xolo/hermes-client/testing` plays a turn, drops the
   socket at that point, reconnects and resyncs. The test asserts the items equal those of the same
   turn played with no drop, after `repaint` from the final snapshot: the same items under the same
   ids. No item is missing or doubled.
3. **The feed:** a sequence of states produces batches that rebuild the same items; a skipped `seq`
   triggers a reset; streaming sends one item per batch.
4. **Actions:** retry and edit send the right `prompt.submit` (row id, else the session ordinal once the window reaches the
   start, and disabled with its reason before that; the deep
   confirmation when any later user message goes; `confirm_empty_truncate`), including retry and
   edit of a session's first turn; a failed submit restores the items; `survivor_row_id_map`
   rebinds row ids, `null` entries included, and item ids stay; the new turn's events arriving
   before `prompt.submit` answers leave one item per id; so does a repaint while a retry or edit is
   in flight, from a snapshot that still holds the replaced rows, which also keeps the `replacing`
   mark; the stale-row and deep-truncation refusals.
5. **HostFiles:** each endpoint, the fallback from `image` to `file`, relative paths, each error
   reason, the cache's limit; and that no token reaches a result.
6. **The `::preview` sandbox,** in Electron and in the iOS and Android WebViews, with a hostile page:
   it cannot read the parent document, storage or cookies, cannot call the bridge, cannot navigate
   the top window or open one, gets the refusal from `window.hermes.send`, and a request it sends
   to the host is refused as unauthenticated.
7. **Rendering:** the DOM component's tests check what renders on screen, not only the markup, as
   ADR 0005's spike learned (a list 0 px wide passed every DOM check): highlighted code, math with its
   font, a Mermaid SVG and its failure, an image, a file card, a preview frame's height.
8. **The connection bar:** each `ConnectionState` maps to its row of §9, with fake timers.
9. **The visual check** (design 0003 §10.5): screenshots next to the mockups, light and dark, on
   Electron and on a phone, and on mobile at the largest text size. The demo host (#39) is extended
   with a session holding every item kind, so each task can be checked against the mockups.
10. **R17**, on the maintainer's devices: a generated 2,000-message session on the demo host opens
    and scrolls back to its start, measured as in the spike; no frame over 250 ms.
11. **Live** (`pnpm test:live`): a turn with tool calls, a delegation and a `::preview` file, read
    live and then from `session.resume`, checks that the stored rows rebuild the same items, and that
    `tool_id` equals the stored `tool_call_id` (§4.4).

## 14. Alternatives considered

- **Build the model inside the DOM component.** One fewer boundary, but protocol logic would live
  in a WebView that runs agent content, designs 0006 and 0007 would extend web code, and the model
  could not be tested without a DOM. The model stays native and platform-free.
- **Pass the whole item list as a prop.** Simplest, and fine on desktop, but each streamed chunk
  would serialize every item across the mobile bridge. The feed (§5.1) sends only changes.
- **Native rendering instead of a DOM component.** Settled by ADR 0005: Markdown, math, Mermaid and
  pages are web content.
- **Each tool row as a card** (round 1's option A) and **a summary line with a side panel** (option
  B): the maintainer chose one rail with rows opening in place (option C), with A's media.
- **Actions always in view** (round 2's option A), **a footer per turn** (option C): the maintainer
  chose Hermes Desktop's hover row on desktop and B's long press on touch, so the chat reads like a
  conversation.
- **Edit in the composer** (round 2's option B): it would collide with the session's draft (R20).
- **Retry and edit only on the last turn** (PRD R38 as first written): Hermes Desktop offers both on
  every turn with the same host call; the maintainer chose to match it.
- **Edit while a turn runs**, interrupting first, as Hermes Desktop does: it races with the running
  turn's last events. Disabled until the turn ends; design 0007's Stop is one tap away.
- **Show the older versions of a reply after a retry,** as Hermes Desktop's picker does: the host has
  deleted them, so they exist only in one client's memory and vanish on reload.
- **A `::preview` page with no network access:** see ADR 0011.

## 15. Open questions and task map

### 15.1 Open questions

1. **`tool_id` and `tool_call_id`.** §4.4's merge assumes a live call's `tool_id` equals its stored
   row's `tool_call_id`. Hermes Desktop relies on the same, but the live task checks it on the
   live host (§13 item 11) and reports on its PR; if they differ, the merge matches by position
   within the turn instead. The live task, not the first model task, so that no task on the
   critical path needs a live host (the maintainer's decision on 2026-12-11, recorded on
   [#17](https://github.com/AzaelCC/hermes-xolo/issues/17)).
2. **File sizes on a card.** The host's file read returns the size with the content. A card shows
   the size once the file was read for Open or Save, or from `GET /api/files` on its folder; the
   media task measures that listing's cost on a large folder and picks one, recording it in its PR.

### 15.2 Task map

Sliced into tasks under [#17](https://github.com/AzaelCC/hermes-xolo/issues/17):

| Task | Sections |
|---|---|
| [#84](https://github.com/AzaelCC/hermes-xolo/issues/84) The item model, built from stored rows | §3, §4.1, §4.3, §6.8 (kinds), §13.1 |
| [#85](https://github.com/AzaelCC/hermes-xolo/issues/85) Live events | §4.2, §4.3, §13.1 |
| [#86](https://github.com/AzaelCC/hermes-xolo/issues/86) Repaint after a reconnect | §4.4 (rules 1–4, 6) |
| [#87](https://github.com/AzaelCC/hermes-xolo/issues/87) The session store on the model, and the R62 drop tests | §4.4, §13.2 |
| [#33](https://github.com/AzaelCC/hermes-xolo/issues/33) Running turns for the stall probe | §4.5 |
| [#88](https://github.com/AzaelCC/hermes-xolo/issues/88) The feed | §5.1, §13.3 |
| [#89](https://github.com/AzaelCC/hermes-xolo/issues/89) The demo host's every-kind and 2,000-message sessions | §13.9, §13.10 |
| [#90](https://github.com/AzaelCC/hermes-xolo/issues/90) The DOM component, its stylesheet and its list | §5, §6.1, §6.15, §10, §12 |
| [#91](https://github.com/AzaelCC/hermes-xolo/issues/91) Following output, Jump to latest, announcements | §6.13, §10 |
| [#92](https://github.com/AzaelCC/hermes-xolo/issues/92) Reply text: Markdown, math, links | §6.2, §6.6 |
| [#93](https://github.com/AzaelCC/hermes-xolo/issues/93) Code blocks | §6.3 |
| [#94](https://github.com/AzaelCC/hermes-xolo/issues/94) Tool rows and the fold | §6.8 |
| [#95](https://github.com/AzaelCC/hermes-xolo/issues/95) Delegated work | §6.9 |
| [#96](https://github.com/AzaelCC/hermes-xolo/issues/96) Thinking, the status line, failed turns, plugin cards | §6.10–§6.12, §6.14 |
| [#97](https://github.com/AzaelCC/hermes-xolo/issues/97) HostFiles | §8.1, §13.5 |
| [#98](https://github.com/AzaelCC/hermes-xolo/issues/98) Images and the viewer | §6.5 |
| [#99](https://github.com/AzaelCC/hermes-xolo/issues/99) File cards, Open and Save | §6.5, §8.2, §15.1 (question 2) |
| [#100](https://github.com/AzaelCC/hermes-xolo/issues/100) Mermaid | §6.4 |
| [#101](https://github.com/AzaelCC/hermes-xolo/issues/101) The desktop preview protocol | §6.7 |
| [#102](https://github.com/AzaelCC/hermes-xolo/issues/102) `::preview` pages | §6.7, §13.6 |
| [#103](https://github.com/AzaelCC/hermes-xolo/issues/103) Retry and edit in the store | §4.4 (rule 5), §7.2, §7.3, §13.4 |
| [#104](https://github.com/AzaelCC/hermes-xolo/issues/104) The action row, the sheet and Copy | §7.1 |
| [#105](https://github.com/AzaelCC/hermes-xolo/issues/105) Retry and edit in the transcript | §7.2, §7.3 |
| [#106](https://github.com/AzaelCC/hermes-xolo/issues/106) The connection bar | §9, §13.8 |
| [#107](https://github.com/AzaelCC/hermes-xolo/issues/107) R17 on real devices | §5.3, §13.10 |
| [#108](https://github.com/AzaelCC/hermes-xolo/issues/108) The live check | §13.11, §15.1 (question 1) |
| [#109](https://github.com/AzaelCC/hermes-xolo/issues/109) Wrap-up | |
