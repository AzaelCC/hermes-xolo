# Design 0004: Sessions and history

- **Status:** Accepted
- **Feature issue:** [#16](https://github.com/AzaelCC/hermes-xolo/issues/16)
- **PRD:** [0001](../prd/0001-chat.md) (Sessions; History and the offline copy)
- **Decisions:** [ADR 0002](../adr/0002-depend-on-hermes-only.md),
  [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md),
  [ADR 0007](../adr/0007-styling-approach.md),
  [ADR 0013](../adr/0013-keep-offline-transcripts-in-a-cache-store-of-their-own.md) (the
  offline copy's store)
- **Builds on:** [design 0001](0001-hermes-client.md) (`HostApi`, `GatewayConnection`),
  [design 0002](0002-device-data-and-first-app.md) (documents, `SessionCache`, `AppApi`, removal),
  [design 0003](0003-design-language.md) (tokens and components),
  [design 0005](0005-transcript.md) (`HistorySource`, the connection bar)

Sections are numbered so tasks can point at them. Code sketches show the shape other tasks rely on.
Host behaviour is cited from Hermes Agent v1.0.0, the commit pinned in
`spec/hermes/contract.properties` (`2e0157dd`).

## 1. Context and goals

Phase 0 lists the latest 50 sessions of a host, opens one by resuming it, and keeps nothing of a
transcript on the device (design 0002 §5.2). Phase 1 makes the list complete and live, lets the user
manage sessions, pages long histories, and keeps an offline copy and a draft per session.

| Requirement | Where |
|---|---|
| R8 The list: most recent first, title and age, a first message for an untitled session | §4.1, §4.2 |
| R9 Pages until the oldest session, no cap | §4.3 |
| R10 Kept current within 5 s; pull or Refresh reloads it | §4.4 |
| R11 Running and waiting, as the host reports them | §5 |
| R12 Search across titles and messages, on the host, as the user types | §6 |
| R13 Rename | §7 |
| R14 Archive and unarchive; the Archived view; search covers it | §4.5, §6, §7 |
| R15 Delete after confirming; a refusal says why | §7 |
| R16 New session from the list | §4.6 |
| R17 Latest messages first, earlier ones on scroll; 2,000 messages within the frame budget | §8 |
| R18 The 20 most recently opened sessions kept on the device; a stored copy shows at once | §9 |
| R19 Offline: the list and stored transcripts open; host actions disabled with the reason | §9.5 |
| R20 A draft per session, across switching and restarts | §10 |
| R21 Removing a host or signing out deletes its transcripts and drafts | §11 |

**Non-goals.** Pinning, unread marks, projects and workspaces, branching, export and bulk delete:
Hermes Desktop has them and the PRD does not. Editing a draft and its attachments: design 0007.
Turning rows into transcript items: design 0005. Keyboard shortcuts: design 0008.

## 2. Overview

```
 UI runtime                                              Trusted runtime (desktop: Electron main)
   Sessions screen / sidebar (§12)                         AppApi (§13)
     SessionListStore (§4) ── session.list ─────┐            ├ sessions: cached / store (§4.7)
     LiveStates (§5) ──────── session.active_list┤ Gateway   ├ offline: OfflineTranscriptStore (§9)
     SessionSearch (§6) ──── /api/sessions/search┤ HostApi   ├ drafts: DraftStore (§10)
     SessionActions (§7) ─── /api/sessions/{id} ─┘ request   └ host(id): HostApi; signOut purges (§11)
   Session screen
     HistoryWindow (§8) ── session.resume, session.transcript ──▶ HistorySource (design 0005 §11.1)
```

Every call to the host goes through `@xolo/hermes-client`: the gateway calls through the host's
`GatewayConnection`, and the REST calls through `HostApi.request`, which on desktop runs in main.
The stores in this design live in `apps/app/src/state/` and are platform-free where they can be, so
their logic is tested with the fakes of design 0001 §9.

## 3. What the host offers

| Need | Call | Source at the pin |
|---|---|---|
| The list, newest activity first, paged | `session.list` `{scope: 'stored', limit, cursor}` | `gateway/session_listing.py` `stored_picker_sessions` |
| Sessions live on the host now | `session.list` `{scope: 'live'}` | `gateway/session_controls.py` `list_sessions` |
| A live session's state | `session.active_list` | `gateway/session_active_list.py` |
| Rows that changed | event `sessions.changed`, event `session.title` | `tui_gateway/change_watcher.py`, `prompt_turn` |
| Archived sessions | `GET /api/sessions?archived=only&order=recent&limit&offset` | `hermes_cli/web_routers/sessions.py` `get_sessions` |
| One row | `GET /api/sessions/{id}` | the same file |
| Search titles and messages | `GET /api/sessions/search?q&limit` | the same file, `search_sessions` |
| The edit fence | `GET /api/sessions/{id}/mutation-snapshot` | the same file |
| Rename, archive | `PATCH /api/sessions/{id}` | the same file, `rename_session_endpoint` |
| Delete | `DELETE /api/sessions/{id}` | the same file, `delete_session_endpoint` |
| Open without history | `session.resume` `{omit_messages: true}` | `gateway/session_controls.py` |
| A page of history | `session.transcript` `{order: 'latest', limit, cursor}` | the contract's `StoredTranscriptParams` |

Three facts shape the design:

- **The gateway's list cannot do R12 or R14.** `session.list`'s `query` matches titles and ids only,
  and it has no archived-only filter. The web routes do both, so search and the Archived view use
  them. They are the same routes design 0005 §8.1 already relies on for host files.
- **Every edit is fenced.** A rename, archive or delete needs a `request_id` and the session's
  `expected_revision`, and a delete also its `expected_generation` (`hermes_cli/web_server_sessions.py`
  `_mutate_session_request`). The mutation snapshot gives both for any session, open or not.
- **Delete goes through REST, not `session.mutate`.** The REST delete also removes the session's
  files on the host, some of which hold secrets (`remove_session_files`); the gateway's mutation
  retires the rows only. Rename and archive use the same REST route for one fence and one error
  mapping. `HttpMethod` gains `'PATCH'` in `@xolo/hermes-client` for this.

Every call passes the host's `profile` when `HostConfig` has one.

## 4. The session list (R8–R10, R14, R16)

### 4.1 Rows

```ts
export interface SessionRow {
  sessionId: string
  title: string                  // the host's title, or the start of the first message (R8)
  untitled: boolean              // title came from the preview
  preview?: string               // the last reply or first message, up to two lines on phones
  lastActiveAt: number           // epoch ms: last_active_at, else started_at
  messageCount: number
  archived: boolean
}
```

`sessionRowFrom(raw)` builds a row from either shape the host returns (a `session.list` row or an
`/api/sessions` row), defensively, as Phase 0 does: a row without an id is skipped. An empty title
takes the preview's first line, cut at 80 characters, and sets `untitled`; with neither, the title
is "Untitled session". Ages use `formatAge`, which goes on past days to weeks, months and years
("now", "3 min", "5 h", "2 d", then "2 w" from 14 days, "3 mo", "1 y"), and the rows are grouped
Today and Earlier, as today.

### 4.2 Order

Most recent activity first (R8), by `lastActiveAt`, ties by `sessionId`. The live list's rows merge
into the first page by id, as in Phase 0, so a session created a moment ago shows before the store
lists it. The live state (§5) never reorders the list.

### 4.3 Paging (R9)

`SessionListStore` loads pages of 50 with `session.list {scope: 'stored', limit: 50, cursor}`, and
loads the next when the user scrolls within 10 rows of the end, with a "Loading more…" row at the
end. `next_cursor: null` ends it. There is no cap: the store keeps every loaded row in memory (a row
is under 1 KB). A page that fails shows "Couldn't load more sessions." with Retry at the end; the
rows above stay.

### 4.4 Staying current (R10)

| Signal | What the store does |
|---|---|
| `sessions.changed` with `changes` for this profile, `seq` one more than the last | Fetch each changed id with `GET /api/sessions/{id}` (at most 25; more is a reload). 404: remove the row. `archived`: move it to the Archived list. Else upsert it and re-sort. `deleted_ids`: remove the rows, then their offline copies and drafts (§11) |
| `sessions.changed` with `full_refresh`, `tree_changed`, or a gap in `seq` | Reload |
| `session.title` | Set that row's title |
| The connection reopens (`GatewayConnection` resync) | Reload, then refresh the live states (§5) |
| Pull to refresh (mobile), Refresh or Mod+R (desktop) | Reload |
| 60 s pass while the list is on screen | Reload the first page only, as a backstop for a missed event |

A reload fetches the first page again and replaces the rows from the start up to what it covers;
loaded rows after it stay until the user reaches them again. The `seq` baseline is per
profile: the first delta after a load or a reconnect sets it without counting as a gap, and a reload
clears it. A host with no `profile` set applies every delta. Events are the main path, so a change shows within the 5 s of R10 while connected.

The store never shows a change the host did not report: after its own rename, archive or delete it
applies what the host answered (§7), not what it asked for.

### 4.5 The Archived view (R14)

The *Sessions | Archived* switch above the list (§12.2) shows the other list. The Archived list
loads with `GET /api/sessions?archived=only&order=recent&limit=50&offset=n`, pages the same way
(`offset` grows by the rows returned; fewer than 50 ends it) and follows the same signals. A host
whose route answers 404 shows "Studio Mac doesn't list archived sessions." in the Archived list.

### 4.6 New session (R16)

New session calls `session.create`, as Phase 0 does, and opens it. It is disabled while the
connection is not open (§9.5).

### 4.7 The cached list

`SessionListDocument` moves to schema 2 and keeps the first 100 rows of each list, so both sides
of the switch open at once and offline (§9.5):

```ts
// key "sessions.<hostId>"
interface SessionListDocument {
  schema: 2
  fetchedAt: number
  sessions: CachedRow[]          // the first 100 of the main list
  archived: CachedRow[]          // the first 100 of the Archived list
}
type CachedRow = Omit<SessionRow, 'untitled'> & { untitled?: boolean }
```

The migration from schema 1 drops its rows: it returns `{schema: 2, fetchedAt: 0, sessions: [],
archived: []}`, a valid empty cache that the first load refills. `cached()` treats a list with
`fetchedAt: 0` as absent, so an upgraded install that starts offline shows "No saved list" (§9.5)
rather than an empty list. A schema-1 row lacks the message
count and the archived flag, and it is cheaper to reload a cache than to invent them. The cache keeps
design 0002 §5.2's rule: a list for a removed host is refused.

## 5. Live state (R11)

`LiveStates` calls `session.active_list` (profile only) every 3 s while a session list or the
sidebar is on screen, the connection is open and the app is in the foreground; and at once after a
`sessions.changed` and a reconnect. It stops when none of those hold. Each row's `status` maps to:

| Host status | Row shows |
|---|---|
| `working`, `streaming`, `starting`, `resuming` | "Running" pill, neutral (§12.2) |
| `waiting` (an approval or a question is open, `_status` in `session_active_list.py`) | "Needs you" pill, warning tone |
| `idle`, or absent | The age |

A session the host does not list shows no state: Xolo infers none (R11). An unknown status shows
none. A failed poll keeps the last answer for one more poll, then clears every pill rather than
show a state that may be gone.

## 6. Search (R12, R14)

`SessionSearch` runs `GET /api/sessions/search?q=<query>&limit=50` 250 ms after the user stops
typing, for a trimmed query of 1 to 200 characters. Each answer carries the query it was for, and an
answer for an older query is dropped. The host searches titles, ids and messages across every
session, archived ones included, and dedupes by conversation, so results are shown as it orders
them.

```ts
export interface SearchResult {
  row: SessionRow                // archived marks it with the "Archived" tag
  snippet: Array<{ text: string; match: boolean }>   // from the host's >>> <<< markers
  matchedTitle: boolean          // the snippet is the preview because the title or id matched
}
```

- **Results** replace the list in place, under the field (§12.3): title, age, and the snippet with
  its matches in `textPrimary` 600, or "Matched in the title" when the host matched the title.
  Archived results carry an "Archived" tag. The switch does not filter them: search always covers
  both lists (R14).
- **The count line** says "4 sessions on Studio Mac, archived ones included"; at 50, "50 or more
  sessions: add a word to narrow it".
- **Nothing found:** "No sessions on Studio Mac match “upload”."
- **A host without the route** (404): search falls back to `session.list {scope: 'stored', query}`
  and says "Searching titles only: Studio Mac doesn't offer message search."
- **A failure:** "Search failed." with Retry. Offline, the field is disabled (§9.5).

Opening a result opens its `session_id`, which the host has already resolved to the conversation's
current segment.

## 7. Rename, archive and delete (R13–R15)

```ts
export interface SessionActions {
  rename(sessionId: string, title: string): Promise<ActionOutcome>
  setArchived(sessionId: string, archived: boolean): Promise<ActionOutcome>
  delete(sessionId: string): Promise<ActionOutcome>
}
export type ActionOutcome =
  | { ok: true; row?: SessionRow }   // rename and archive: the row as the host now has it
  | { ok: false; reason: ActionRefusal; message: string }
export type ActionRefusal = 'busy' | 'notFound' | 'denied' | 'unavailable' | 'invalid' | 'offline' | 'failed'
```

Each action:

1. reads `GET /api/sessions/{id}/mutation-snapshot` for `runtime_revision` and
   `runtime_generation`; `exists: false` is `notFound`;
2. sends `PATCH /api/sessions/{id}` with `{title}` or `{archived}`, or `DELETE /api/sessions/{id}`
   with `expected_generation` as well, each with a fresh `request_id` (a UUID) and
   `expected_revision`;
3. on `revision_conflict` or `stale_generation`, reads the snapshot again and sends once more with a
   new `request_id`; a second conflict is `failed`.

| Host answer | Reason | Message |
|---|---|---|
| 2xx | | the row updates from the answer; a deleted row leaves (`already_absent` counts as deleted) |
| `session_busy`, `unknown_execution` | `busy` | "Studio Mac didn't delete it: the session is running. Stop it, then try again." (rename and archive: "…didn't rename it…", "…didn't archive it…") |
| 404 `not_found` | `notFound` | "This session is no longer on Studio Mac." The row is removed |
| 403 `permission_denied`, `profile_mismatch` | `denied` | "Studio Mac doesn't let you change this session." |
| 503 `runtime_draining`, `storage_unavailable` | `unavailable` | "Studio Mac is busy. Try again in a moment." |
| 400 `invalid_params`, 422 | `invalid` | "Studio Mac didn't accept that title." |
| The connection is not open | `offline` | the connection bar's text (§9.5) |
| Anything else | `failed` | "Couldn't delete it. Try again." (and the same for the other verbs) |

The message never repeats the title the user typed, and nothing is retried later (R19).

- **Rename** (R13): the rename sheet (§12.4) takes 1 to 200 characters after trimming; Save is the
  primary action and stays disabled for an unchanged or empty title. A refusal shows under the field
  and the sheet stays open. The new title shows on every client because the host broadcasts it.
- **Archive and unarchive** (R14): from the actions sheet or menu, without a confirmation; the row
  moves to the other list and a polite announcement says "Archived “title”." An open session that
  is archived stays open.
- **Delete** (R15): always confirmed in a dialog that names the session and says it is deleted for
  every client and cannot be undone (§12.4). While the call runs, Delete shows busy and the dialog
  stays. A refusal keeps the dialog open with the reason under the text in `dangerText` (`alert`
  role), Delete disabled and Close as the way out. On success the row leaves, an open copy of the
  session closes to the list, and its offline copy and draft are deleted (§11).

## 8. History (R17)

`HistoryWindow` implements design 0005's `HistorySource` (its §11.1) for the open session:

```ts
export interface HistorySource {
  rows: readonly TranscriptMessage[]   // the loaded window, oldest first; it starts at a user row
  firstOrdinal: number                 // see §8.3
  hasEarlier: boolean
  loadEarlier(): Promise<void>
  savedAt?: number                     // the offline copy's time, while it is shown (§9.4)
}
```

### 8.1 Opening

1. If an offline copy exists, show it at once (§9.4).
2. `session.resume {session_id, omit_messages: true}`: it attaches the session for live events and
   returns its state without reading the whole history (`gateway/session_controls.py`: "a
   whole-lineage read here made every open of a long chat cost seconds").
3. `session.transcript {session_id, order: 'latest', limit: 100}`: the newest page. Its rows replace
   the stored copy (a feed `reset`, design 0005 §5.1) and the copy is saved again (§9.3).

### 8.2 Earlier pages

`loadEarlier` reads the next page with the last `next_cursor`, 100 rows at a time, and prepends it.
One load runs at a time; a call during it waits for it. The window orders rows by `row_id`
(compaction rows included) whichever order a page arrives in. As design 0005 §11.1 requires, rows
above a page's first user row are held back until the page above arrives, and a page with no user
row makes the window load on. `next_cursor: null` sets `hasEarlier` false, and the session store
adds the notice "Start of the session · 12 March, 09:14" from the first row's time (design 0005
§6.15). A failed page rejects `loadEarlier` with "Couldn't load earlier messages.", which the
transcript shows with Retry above the first item; `hasEarlier` stays true.

`reset: true` in an answer means the rows the cursor covered changed shape (a compaction rotated
the segment): the window drops everything and reads the newest page again.

### 8.3 Ordinals

Ids of design 0005 §3.3 need each user row's ordinal to be stable within a window and across
repaints, not its count from the session's start, which is unknown until the first page arrives. The
window numbers user rows from the first one it loaded, which is 0. Earlier pages take negative
ordinals; `firstOrdinal` is the ordinal of the window's first user row. A window that is rebuilt from
nothing (a `reset`, a new open) starts over at 0, which is a feed `reset` anyway.

The host counts `truncate_before_user_ordinal` from the session's first message, so an ordinal is
never sent as one. A message's place in the session is `ordinal - firstOrdinal`, known only once
`hasEarlier` is false; design 0005 §7.2 uses it only then, and otherwise retries and edits by row id
alone (design 0005 §3.1 and §7.2 are edited in this PR to say so).

### 8.4 Newer rows

After a turn completes, and after a reconnect, the window reads the newest page again. Rows from its
first `row_id` on replace the window's; if that page does not reach back to the window's newest row
(more than 100 rows arrived meanwhile), the window starts again from it. Design 0005 §4.4's repaint
takes these rows where it took `session.resume`'s, so its merge is unchanged.

### 8.5 What R17's budget needs

Pages of 100 rows; the whole loaded window kept in memory and never re-read per frame (design 0005
§5.3); `loadEarlier` called by the transcript when its first item nears the viewport. A 2,000-message
session is 20 pages. The resume call carries no rows, so opening costs one page.

## 9. The offline copy (R18, R19)

### 9.1 What is kept

```ts
export interface OfflineTranscript {
  schema: 1
  hostId: HostId
  sessionId: string
  title: string
  savedAt: number                // when these rows were read from the host
  openedAt: number               // the last time the session was opened on this device
  complete: boolean              // the rows reach the session's first row
  firstOrdinal: number           // as §8.3, for the saved rows
  rows: StoredTranscriptRow[]    // the host's rows, oldest first, starting at a user row
}
```

The copy holds the host's rows, not items: design 0005 rebuilds items with `itemsFromHistory`, so a
change to the item model needs no migration. Live-only details (a tool's output seen on this device)
are not kept.

### 9.2 Limits

- **Per session:** the newest rows of the window, at most 400 rows and 4 MiB of JSON, cut at a user
  row. A cut copy has `complete: false`, and offline the transcript ends at the top with "Earlier
  messages aren't saved on this device."
- **Per host:** the 20 most recently opened sessions (R18). Saving a 21st deletes the copy with the
  oldest `openedAt`.
- **In all:** 256 MiB across hosts; past it, the oldest `openedAt` copies go first.

### 9.3 When it is saved

After the newest page loads on open (§8.1) and after each newer read (§8.4), at most once every 5 s
per session, and at once when the app goes to the background or the session closes. Opening a
session sets its `openedAt`, even offline. A write for a host that is gone is refused (§11).

### 9.4 Opening a stored copy (R18)

The copy's rows show at once, with `savedAt` set. While the host's newest page loads, the
connection bar (design 0005 §9) shows a new row:

| State | Shown when | Tone | Text | Action |
|---|---|---|---|---|
| Stored copy | A copy is shown, the connection is open, the host's page has not loaded | info, with a spinner | "Saved copy from 12:40. It may be out of date: loading the latest…" | |
| Stored copy, load failed | The page failed | warning | "Saved copy from 12:40. Couldn't load the latest." | Retry |

When the page arrives the rows are replaced and the row goes. The Offline row of design 0005 §9
("Offline. Showing the copy saved at 12:40.") takes `savedAt` from here. The time is the device's
local time, with the date when it is not today.

### 9.5 Without a connection (R19)

"Without a connection" is any connection state but `open`: offline, reconnecting, connecting and
sign-in needed. The connection bar shows which, and its text is the reason every disabled action
gives. Nothing is queued.

| Where | Works | Disabled, with the reason |
|---|---|---|
| Session list | The cached rows of both lists, and the switch; with no cached list, "No saved list. It loads when Studio Mac is back." | New session; search (the field says "Search needs Studio Mac"); rename, archive and delete (the sheet or menu says "These need Studio Mac, which is offline." with the items disabled) |
| A row with no stored copy | Shows "Not saved on this device" as its preview | Opening it shows "This session isn't saved on this device. It opens when Studio Mac is back." |
| A stored transcript | Opens and scrolls; copy, open links already loaded | Send (the composer says "Sending needs Studio Mac. Your draft is kept."), answer, retry, edit, switch model, rename, archive, delete, load earlier |

The offline wording uses the connection bar's state: "is offline", "can't be reached", "needs you to
sign in again".

### 9.6 Where it lives

The copies live in a store of their own, outside the document store, in a cache location the
platform may clear ([ADR 0013](../adr/0013-keep-offline-transcripts-in-a-cache-store-of-their-own.md)):

```ts
export interface OfflineTranscriptStore {             // @xolo/data; one per install
  get(hostId: HostId, sessionId: string): Promise<OfflineTranscript | undefined>
  put(copy: OfflineTranscript): Promise<void>         // applies §9.2's limits
  touch(hostId: HostId, sessionId: string, openedAt: number): Promise<void>
  list(hostId: HostId): Promise<Array<{ sessionId: string; savedAt: number }>>
  delete(hostId: HostId, sessionId: string): Promise<void>
  deleteHost(hostId: HostId): Promise<void>
  clear(): Promise<void>                              // AppApi.reset()
}
```

- **Mobile:** a SQLite database of its own, `offline-transcripts.db`, opened with `expo-sqlite`'s
  `openDatabaseAsync` in the platform's cache directory (iOS `Library/Caches`, Android `cacheDir`):
  neither is backed up, and the system may clear them under storage pressure. One table,
  `copies(host_id, session_id, opened_at, saved_at, schema, body)`, keyed by host and session.
- **Desktop:** one file per copy in main, `userData/offline/<hostId>/<sha256(sessionId)>.json`,
  written atomically (a temporary file, then rename), with a small index file per host. The renderer
  reaches it only through `AppApi` (§13).

A copy that does not parse, or has a newer `schema`, is deleted and treated as absent: it is a
cache, so unlike design 0002's documents nothing is lost by dropping it. A copy whose body fails to
write leaves the previous one.

## 10. Drafts (R20)

```ts
// key "drafts.<hostId>" in the DocumentStore
interface DraftsDocument {
  schema: 1
  drafts: Record<string, { text: string; updatedAt: number }>   // by session id
}
export interface DraftStore {
  get(hostId: HostId, sessionId: string): Promise<string | undefined>
  set(hostId: HostId, sessionId: string, text: string): Promise<void>   // '' deletes
  delete(hostId: HostId, sessionId: string): Promise<void>
}
```

- Design 0007's composer calls `set` 400 ms after the user stops typing, and at once when the session
  changes, the window loses focus or the app goes to the background. `get` fills the composer when a
  session opens.
- At most 50,000 characters a draft: `set` rejects longer with a new `DataError` kind, `tooLarge`
  ("This draft is too long to keep on the device."), which design 0007's composer shows. At most
  512 KiB of JSON in a host's drafts document, and 2 MiB across all hosts: past either, the drafts
  with the oldest `updatedAt` go first, never the one being written. The bound keeps the store it
  shares with the hosts document small (ADR 0013's reason applies to drafts too): on desktop a
  draft write rewrites `data.json`, and the drafts add at most 2 MiB to it whatever the number of
  hosts.
- **An unreadable or newer drafts document** is never written over (design 0002 §3): `get`
  answers `undefined`, and `set` rejects with `DataError` `unreadable` or `newer`. The composer
  keeps the text in memory and says once "This draft isn't saved on the device." Sending still
  works. Reset Xolo clears it, as for any other document.
- A draft is deleted when the host accepts the message it became (`prompt.submit` answers), when its
  session is deleted (§7, §4.4), and with its host (§11).
- A draft is text the user typed and nothing else: never a `Secret`, never an attachment's bytes.
  Design 0007 may add attachment references to the entry; it bumps the schema to do so.

Drafts are small, so they live in the document store with design 0002's rules: an unreadable or
newer document is never written over.

## 11. Deletion with the host (R21)

| Event | Deleted |
|---|---|
| Remove host (`HostRepository.remove`) | Secrets, then the session cache, drafts and offline copies, then the host's entry (design 0002 §4.4's order, extended) |
| Sign out (`AppApi.host(id).signOut()`) | Drafts and offline copies, after the sign-in is gone |
| A changed URL (design 0002 §5.1 signs the host out) | The same as sign-out |
| A session deleted here or reported deleted (§4.4) | Its offline copy and draft |
| Reset Xolo (`AppApi.reset()`) | Everything, the offline store included |

An expired sign-in is not a sign-out: the user's data stays until they sign out or remove the host.
Writes to the session cache and drafts share the hosts document's queue (design 0002 §5.2), so a
write that arrives while its host is being removed is refused and nothing outlives the host. An
offline copy is too large to hold that queue: `put` checks under the queue that the host exists,
writes the copy off it (a temporary row or file), then commits it (the rename, or the row's swap)
under the queue after checking again. A copy whose host went meanwhile is discarded.

## 12. Screens

The chosen mockups are in [`0004-sessions-and-history/`](0004-sessions-and-history/), each as HTML
and as a PNG in light and dark. Round 1 and its choice are recorded on
[#23](https://github.com/AzaelCC/hermes-xolo/issues/23). Where a mockup's exact value differs from a
token or from design 0003 §6, the token wins; the mockup decides layout and look (DESIGN.md).

### 12.1 What each screen shows

| Mockup | Screen |
|---|---|
| [`list`](0004-sessions-and-history/list-light.png) | The phone list: New session, the switch, rows with the live pills (§5) |
| [`search`](0004-sessions-and-history/search-light.png) | Search in place, with snippets and the Archived tag (§6) |
| [`archived`](0004-sessions-and-history/archived-light.png) | The Archived side of the switch (§4.5) |
| [`actions`](0004-sessions-and-history/actions-light.png), [`archived-actions`](0004-sessions-and-history/archived-actions-light.png) | Long-press: the actions sheet; on an archived session, Unarchive first (§7) |
| [`desktop`](0004-sessions-and-history/desktop-light.png) | The sidebar: pills, the switch, the ⋯ menu on hover (§7) |
| [`desktop-search`](0004-sessions-and-history/desktop-search-light.png) | Search in the sidebar |
| [`rename`](0004-sessions-and-history/rename-light.png) | The rename sheet (a dialog on iPad and desktop) |
| [`delete`](0004-sessions-and-history/delete-light.png), [`delete-refused`](0004-sessions-and-history/delete-refused-light.png) | The delete confirmation, and the host's refusal in it |
| [`offline-list`](0004-sessions-and-history/offline-list-light.png), [`offline-session`](0004-sessions-and-history/offline-session-light.png), [`offline-actions`](0004-sessions-and-history/offline-actions-light.png) | Offline (§9.5) |
| [`stored-copy`](0004-sessions-and-history/stored-copy-light.png) | A stored copy while the host's page loads (§9.4) |
| [`earlier`](0004-sessions-and-history/earlier-light.png), [`start`](0004-sessions-and-history/start-light.png) | Loading earlier messages, and the start of the session (§8.2) |

### 12.2 Components this design adds to design 0003 §6

In `apps/app/src/design/`, each with its states and tests:

- **`StatePill`:** `caption` 600 in a `full`-radius pill, padding 2 × 8. `tone: 'neutral'`
  (`textSecondary` on `surfacePressed`) or `'warning'` (`warningText` on `warningSurface`). On a
  pressed, hovered or selected row the neutral pill fills `surfaceRaised` instead, so its edge stays
  visible on those fills (`textSecondary` on `surfaceRaised` is in the contrast table). It sits
  where the age goes in `ListRow` and the sidebar row, and stacks under the title with the age at
  `fontScale >= 1.5` as the meta does. Its text is part of the row's accessible name ("running",
  "needs your answer").
- **`SegmentedControl`:** two or more options on a `full`-radius `surfacePressed` track with 3 dp
  inside; the selected one on `surfaceRaised` with `bodyStrong`, the others `body` in
  `textPrimary`; at least 32 dp tall on phones, 28 on desktop, growing with its text. Role
  `tablist` with `tab` children and `selected` state.
- **`SearchField`:** the sidebar's search field made a component: `full` radius on
  `surfacePressed`, the search glyph, a clear button once it has text, the `focusRing` edge when
  focused, and `disabled` with its placeholder as the reason.
- **`ActionSheet` and `Menu`:** design 0003 §6.8's sheet and menu, built here as their first use:
  a header (the session's title, and its age and message count in `caption`), items at least the
  hit target tall with a 20 dp glyph, destructive items in `dangerText`, disabled items at 45% with
  the reason in the header. A destructive item that is pressed, hovered or focused fills
  `dangerSurface`, not `surfacePressed`, so its text keeps a listed pair (design 0003 §4.3).
- **`Dialog`:** design 0003 §6.8's dialog, with an error slot in `small` `dangerText` (`alert` role)
  above the actions.

With the fills above, every pair is already in design 0003 §4.3's contrast table.

### 12.3 Layout and behaviour

- **Phone list:** `Screen` with the title "Sessions" and the host under it; the search button in
  the bar opens the search field in place of New session and the switch, with Cancel. Rows are
  `ListRow`s. Pull to refresh reloads (§4.4).
- **Row actions:** long-press opens the `ActionSheet` (Rename, Archive or Unarchive, Delete…). A
  screen reader reaches the same items as the row's custom actions, so long-press is never the only
  way. On desktop, hovering or focusing a sidebar row shows its ⋯ `IconButton`, which opens the
  `Menu`; right-click opens it too. The session screen's ⋯ in the bar offers the same items.
- **Desktop sidebar:** the switch sits under the search field; search results replace the rows in
  the sidebar (§6). Refresh and Mod+R reload.
- **Empty states:** "No sessions yet." (the mark above it, as today), "No archived sessions.", and
  §6's "No sessions … match".
- **Every state** of DESIGN.md rule 16 is designed: loading (the cached rows, else three
  placeholder rows), error (§4.3, §6), offline (§9.5), a long title (one line with an ellipsis; the
  full title in the accessible name), 200% text (the pill and age stack), and dark.

## 13. AppApi additions

```ts
export interface AppApi {
  // … design 0002 §6, with sessions.cached and sessions.store at schema 2 (§4.7)
  offline: Pick<OfflineTranscriptStore, 'get' | 'put' | 'touch' | 'list' | 'delete'>
  drafts: DraftStore
}
```

`HostApi.request` carries the REST calls of §4–§7 as it carries design 0005's host files. On desktop
`offline` and `drafts` cross the IPC bridge (`@xolo/data/ipc`), and main checks every argument
before it touches storage: a known host id; a session id of 1 to 256 characters; a copy within
§9.2's limits, with `rows` an array of objects; a draft within §10's. A failure crosses as its
`DataError` kind. The desktop proxy applies §9.2's row and size cut to an offline copy before
sending it, so saving a large window works the same on desktop and mobile; main still refuses an
over-limit copy that a misbehaving renderer sends.

## 14. Security and privacy

- **No secrets in any of it.** Rows, transcripts and drafts are the user's content, not credentials.
  The composer never writes a `Secret` into a draft, and a token is typed only in the sign-in screen,
  which is not a draft.
- **Transcripts on the device are a new kind of data at rest.** They stay in the app's sandbox
  (mobile) or `userData` (desktop), out of backups on mobile (§9.6), bounded (§9.2), and deleted with
  the host or the sign-in (§11). Like the session list cache, they are not encrypted beyond the
  platform's own file protection; a person with the unlocked device can read what the app shows.
- **Delete removes the host's copies.** §3 explains why delete uses the route that scrubs the
  session's files on the host.
- **Nothing logged.** Titles, previews, snippets, search queries, rows and drafts never go to logs or
  error messages. Error messages are fixed text with the host's display name (§7).
- **Untrusted rows.** Rows and snippets are drawn as text, never as HTML: the snippet's markers are
  parsed into ranges (§6). The transcript's own rules for agent content are design 0005 §12's.

## 15. Testing

- **Unit tests (Vitest, fakes of design 0001 §9):** `sessionRowFrom` on both row shapes and bad
  rows; paging and the end of the list; every row of §4.4's table, a `seq` gap and the 25-id limit;
  the live state mapping and its poll's start and stop (fake timers); search's debounce, dropped stale
  answers, snippet parsing and the title-only fallback; each action's fence, its one retry on a
  conflict and every row of §7's table; `HistoryWindow`'s held-back rows, a page with no user row,
  `reset`, ordinals across pages and the newer-rows splice; `OfflineTranscriptStore`'s limits, LRU
  order, the 256 MiB cap and dropping an unreadable copy (on an in-memory backend); drafts' limits;
  and §11's deletions, including a write that races a host removal.
- **The demo host** gains enough sessions to page (120), archived sessions, a running and a waiting
  session, search answers, refusals for a running session's delete, and a 2,000-message session for
  R17 (design 0005 §13).
- **The live suite** (`pnpm test:live`, #108) adds: list paging to the end, a rename and an archive
  seen in `sessions.changed`, a delete refused while a turn runs, search on message text, and
  `session.transcript` paging back to the first row.
- **By hand:** R17's frame budget on the maintainer's devices (design 0005 §13, item 10); offline on a
  phone in flight mode and on desktop with the network off; the screens against the mockups, in light
  and dark, at 200% text, and DESIGN.md's keyboard walk on desktop.

## 16. Alternatives considered

- **Only the gateway, no REST.** `session.list`'s `query` searches titles and ids only and cannot list
  archived sessions, and `session.mutate`'s delete leaves the session's files on the host. Using the
  REST routes is what Hermes Desktop does: its list search, edits and fence go through them
  (`apps/desktop/src/api/sessions.ts`).
- **Rename and archive through `session.mutate`.** It works, but would give two fences and two error
  mappings for one menu; REST covers all three.
- **The offline copy in the document store.** On desktop that is one JSON file rewritten whole on
  every write; 20 sessions of up to 4 MiB each would make every host edit rewrite tens of MiB. See
  ADR 0013.
- **Encrypting the offline copy.** The keys would live in the same secret store whose loss already
  signs the user out; the copy would be lost with it and gain little against a person holding the
  unlocked device. Kept as an open question for Phase 4's hardening.
- **Round 1's other options** (recorded on #23): the Archived row at the list's end (unreachable once
  R9 drops the cap), a Live section on top (breaks R8's order), and a leading dot (a new use of the
  accent, DESIGN.md rule 8).

## 17. Open questions and task map

### 17.1 Open questions

1. **`sessions.changed` on a relay.** The event comes from the host's change watcher. If the live
   suite shows a host that does not send it through its session relay, §4.4's 60 s backstop is too
   slow for R10, and the list task polls the first page every 5 s while it shows instead. The task
   that finds it records it on its issue and here.
2. **Encrypting stored transcripts** (§16), revisited in Phase 4.

### 17.2 Task map

Sliced into tasks under [#16](https://github.com/AzaelCC/hermes-xolo/issues/16):

| Task | Sections |
|---|---|
| [#136](https://github.com/AzaelCC/hermes-xolo/issues/136) The demo host's session list, routes and events | §3, §4.5, §5–§7, §15 |
| [#137](https://github.com/AzaelCC/hermes-xolo/issues/137) The demo host's history paging | §8.1, §8.2, §15 |
| [#138](https://github.com/AzaelCC/hermes-xolo/issues/138) Rows, paging and the schema-2 cache | §4.1–§4.3, §4.6, §4.7, §12.3 |
| [#139](https://github.com/AzaelCC/hermes-xolo/issues/139) Live states and `StatePill` | §5, §12.2 |
| [#140](https://github.com/AzaelCC/hermes-xolo/issues/140) `SessionActions` and the edit fence | §3, §7 |
| [#141](https://github.com/AzaelCC/hermes-xolo/issues/141) `ActionSheet`, `Menu` and `Dialog` | §12.2 |
| [#142](https://github.com/AzaelCC/hermes-xolo/issues/142) `HistoryWindow` | §8.1–§8.4 |
| [#143](https://github.com/AzaelCC/hermes-xolo/issues/143) `OfflineTranscriptStore` | §9.1, §9.2, §9.6, §11, §13 |
| [#144](https://github.com/AzaelCC/hermes-xolo/issues/144) `DraftStore` | §10, §13 |
| [#145](https://github.com/AzaelCC/hermes-xolo/issues/145) The Archived view and `SegmentedControl` | §4.5, §4.7, §12.2, §12.3 |
| [#146](https://github.com/AzaelCC/hermes-xolo/issues/146) Search and `SearchField` | §6, §9.5, §12.2, §12.3, §14 |
| [#147](https://github.com/AzaelCC/hermes-xolo/issues/147) Rename, archive and delete on screen | §7, §9.5, §11, §12.3 |
| [#148](https://github.com/AzaelCC/hermes-xolo/issues/148) Opening sessions on the history window | §8 |
| [#149](https://github.com/AzaelCC/hermes-xolo/issues/149) Offline copies on desktop | §9.6, §13 |
| [#150](https://github.com/AzaelCC/hermes-xolo/issues/150) Offline copies on mobile | §9.6 |
| [#151](https://github.com/AzaelCC/hermes-xolo/issues/151) The composer's draft | §10 |
| [#152](https://github.com/AzaelCC/hermes-xolo/issues/152) Deletion with the host | §11 |
| [#153](https://github.com/AzaelCC/hermes-xolo/issues/153) Events and reloads | §4.4, §5, §11 |
| [#154](https://github.com/AzaelCC/hermes-xolo/issues/154) Saving and opening the offline copy | §8.1, §9.3, §9.4 |
| [#155](https://github.com/AzaelCC/hermes-xolo/issues/155) Offline in the list and stored sessions | §4.6, §4.7, §9.5 |
| [#156](https://github.com/AzaelCC/hermes-xolo/issues/156) The live suite, and §17.1 question 1 | §15, §17.1 |
| [#157](https://github.com/AzaelCC/hermes-xolo/issues/157) Wrap-up | The status line |
