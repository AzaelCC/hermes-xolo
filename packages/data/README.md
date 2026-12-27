# @xolo/data

Platform-free storage in the trusted runtime: [design 0002 §3–§4](../../docs/design/0002-device-data-and-first-app.md).
On desktop these objects run only in Electron main.

- `@xolo/data` exports the document types, `DocumentStore`, shared schemas, `createDocumentStore`,
  `INSTALL_DOCUMENT_KEY`, `IndexedSecretStore`, and `createAppApi` with the `AppApi`,
  `HostRepository`, `HostDraft`, `HostSummary` and `DraftStore` types (design 0002 §5–§6,
  design 0004 §10).
- `OfflineTranscriptStore` keeps offline transcript copies over an `OfflineTranscriptBackend`
  (design 0004 §9, ADR 0013). It applies the 400-row and 4 MiB copy limits, evicts by `openedAt`
  past 20 per host and 256 MiB in all, drops copies that do not parse or are newer, and checks
  the host under the repository queue around an off-queue write. Desktop main passes its file
  backend and the mobile app passes its SQLite cache backend; tests and the demo pass
  `MemoryOfflineTranscriptBackend`. `@xolo/data/testing` exports
  `describeOfflineTranscriptBackendContract`, the shared suite both backend implementations run.
- `@xolo/data/testing` exports `MemoryDocumentStore`. Its `values` map contains raw JSON so tests
  can seed unreadable or future documents. It uses the same decoding and write policy as adapters.
  `createTestAppApi` builds an `AppApi` over in-memory stores and a `FakeTransport`.

The composition root of each app builds one `AppApi` with `createAppApi({ documents, secrets,
adapters, secretsPersist, offline })`, after `secrets.initialize()`. The UI gets only that object (on
desktop, its IPC proxy). Its repository, cache and draft store queue every change to the hosts
document, the session cache and the drafts documents together; secret writes keep the secret
store's own queue.

Platform document adapters provide the four raw `DocumentStorage` operations and wrap them with
`createDocumentStore`. Reads distinguish absent, unreadable, future and valid documents. Migrations
run one version at a time in memory on read; they do not rewrite stored bytes. All current documents
start at schema 1, with no historical migrations. Writes refuse unreadable or future documents;
per-key deletion never discards a corrupt container. After the user confirms Reset Xolo, the
trusted `AppApi` clears secrets, calls `DocumentStore.reset()` to remove all documents, and clears
the offline store.

Reset shares the write queue and, by default, enumerates and deletes every raw key without schema
checks. This default is not atomic: a failed deletion can leave a partial reset; retry removes
the remaining keys. A platform may supply `DocumentStorage.reset()` to replace a broken container without
reading it. Desktop uses this hook for an atomic reset of its JSON file; ordinary deletion and
key enumeration reject when that file is unreadable. A failed atomic reset preserves the file.

Create one `IndexedSecretStore` around the platform's raw `SecretStore`, supplying the documents
and a `createInstall` callback that generates a UUID and epoch timestamp. Call `initialize()` at
startup and handle an unreadable or future install before showing the app. The wrapper also runs
initialization before every first secret operation, so a caller cannot accidentally read secrets
before reinstall cleanup. Initialization failures can be retried.

Pass the wrapper to every `HostSession` and header writer; keep the raw adapter private to the
composition root. It accepts only auth keys and the eight header slots cleanup can enumerate.
`set` indexes a host before storing a value; sign-out's `delete` retains the index entry for any
remaining headers. `removeHost` deletes all nine keys before removing the host's index entry.
The repository deletes the host's session cache, drafts and offline copies before its document
entry, after `removeHost` succeeds. Sign-out and a changed URL delete drafts and offline copies
after the stored session is gone; an expired sign-in deletes nothing.

All operations share a promise chain per backing secret adapter, including across wrapper
instances. Reads use the same queue so they cannot observe unfinished cleanup or host removal.
A failed operation rejects its caller and leaves the queue usable. A corrupt index
blocks indexed writes and cleanup without discarding the record that identifies surviving secrets.
