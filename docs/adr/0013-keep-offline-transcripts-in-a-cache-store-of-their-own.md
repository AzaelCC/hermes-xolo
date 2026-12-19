# ADR 0013: Keep offline transcripts in a cache store of their own

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

PRD 0001 R18 asks Xolo to keep on the device the transcripts of the 20 sessions most recently opened
on each host, and R19 to open them without a connection. Until now the device has held only small
records: hosts, their settings and each host's session list, as versioned JSON documents behind
design 0002's `DocumentStore`. On mobile that is `expo-sqlite`'s key-value store; on desktop it is
one `data.json` in Electron's `userData`, rewritten whole and atomically on every write through one
queue.

Transcripts are different in kind:

- **Size.** A long session is thousands of rows. Design 0004 §9.2 caps a copy at 400 rows and 4 MiB,
  so 20 sessions on a few hosts are tens to hundreds of MiB, against kilobytes for everything else.
- **Write rate.** A copy is saved after each completed turn (design 0004 §9.3), so writes are
  frequent while the user chats.
- **Worth.** The host keeps the real transcript. A copy is a cache: losing it costs a reload, while
  losing the hosts document costs the user's setup. Design 0002 never writes over a document it
  cannot read; a cache should simply be dropped.
- **Backups.** Nothing about a cache belongs in the phone's backup or on another device.

Putting copies in `data.json` would make every edit of a host rewrite every transcript, and put
chat content in the same file and the same "never write over" rule as the user's setup.

## Decision

We keep offline transcripts in an `OfflineTranscriptStore` of their own, outside the document
store, in a location the platform treats as a cache: on mobile a separate SQLite database,
`offline-transcripts.db`, in the platform's cache directory (iOS `Library/Caches`, Android
`cacheDir`); on desktop one file per copy under `userData/offline/<hostId>/`, written atomically by
main. A copy that cannot be read, or was written by a newer version, is deleted and treated as
absent. The store enforces the limits of design 0004 §9.2 and is cleared with its host, on sign-out
and on reset (design 0004 §11).

## Consequences

- Host edits and session-list writes stay small and fast; a transcript write touches one copy.
- Mobile copies are out of backups, and the OS may clear them under storage pressure. Opening such a
  session offline then says it is not saved on this device (design 0004 §9.5), which R18 allows: the
  copy is a convenience, not the record.
- There are now two stores to clear on removal, sign-out and reset, and design 0002's removal order
  gains a step. The deletion tests cover both stores.
- The cache has its own schema version and needs no migrations: a copy from another version is
  dropped and rebuilt from the host.
- Chat content rests on the device unencrypted beyond the platform's file protection, like the
  session list's previews today. Design 0004 §17.1 keeps encryption as an open question.

## Alternatives

- **The document store**, one key per copy. Simple, but on desktop every write rewrites the whole
  container, and a damaged copy would trigger design 0002's "unreadable" handling meant for the
  user's setup.
- **Tables in the app's main SQLite database on mobile.** It is backed up with the app's data, and
  cannot be put in the cache directory without moving the documents too.
- **Desktop's `IndexedDB` in the renderer.** It would put storage in the sandboxed renderer, which
  holds no data of its own today, and split the desktop's storage between two processes.
- **No offline copy, only memory.** Does not meet R18 or R19.
