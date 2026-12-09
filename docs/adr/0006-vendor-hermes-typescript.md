# ADR 0006: We vendor Hermes' TypeScript client code unchanged, pinned to a commit

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** [ADR 0003](0003-generate-contract-from-pinned-spec.md)

## Context

[ADR 0003](0003-generate-contract-from-pinned-spec.md) pinned Hermes' OpenRPC contract and generated
Kotlin types from it, because hand-written types drift from the server without warning. With Xolo now
one TypeScript app ([ADR 0005](0005-one-typescript-app-expo-and-electron.md)), the generator has no
reason to exist: Hermes already generates the TypeScript.

Hermes keeps four MIT-licensed files in `apps/shared/src` that a client needs:

- `gateway-contract.generated.ts`: the contract's types, generated from the same OpenRPC file and
  kept in step with the server by Hermes' own CI;
- `json-rpc-channel.ts`: the JSON-RPC request channel;
- `json-rpc-gateway.ts`: the gateway client, with reconnect and event replay;
- `gateway-events.ts`: the event types.

They import only each other and no browser or Node API. Spike [archive #22](https://github.com/AzaelCC/xolo-archive/issues/22) (ADR 0005, Spike results item 1)
vendored them with zero edits. They type-checked under strict TypeScript, Hermes' own tests for them
(44) passed against the copy, and they ran on the Hermes JS engine on Android and iOS and in Electron
on macOS and Windows. Two settings were needed, both in our configuration, not in the files: Metro
has to resolve the TypeScript-ESM specifier `./x.js` to `./x.ts`, and `exactOptionalPropertyTypes`
has to stay off wherever these files are type-checked.

## Decision

We copy those four files, and Hermes' tests for them, unchanged into one workspace package, from the
hermes-agent commit we pin. The pin stays where it is, in `spec/hermes/contract.properties`
(today `7e39facb`), and that file and the vendored files are never edited by hand. Re-pinning is done
only with the repo's re-pin script, which copies the files at a new commit, updates
`contract.properties` and fails if their imports reach a file outside the vendored set. It is
committed together with whatever the new code breaks. The OpenRPC contract
(`spec/hermes/gateway-contract.openrpc.json`) and our generator (`:codegen`) go.
Code that wraps or extends the vendored client lives in our own packages.

## Consequences

- One source of truth: the types and the client logic are Hermes', at a commit we choose. Re-pinning
  is a reviewable diff of Hermes' own code, not a regenerated tree.
- We stop maintaining a generator and our own port of the channel and gateway client. Fixes Hermes
  makes to reconnect and replay arrive with the next re-pin.
- Types are compile-time only. Nothing checks at run time that a frame matches its type, which is
  also how Hermes' own clients work. ADR 0003's decoding rules (ignore unknown fields, tolerate
  unknown enum values, report an event that fails to decode instead of dropping the connection)
  become rules for our code that reads frames; the design for the hermes-client says where.
- The vendored package has its own TypeScript settings: strict, without
  `exactOptionalPropertyTypes`. Our own packages can be stricter only if they consume the vendored
  package through emitted declarations.
- Hermes' tests for the vendored files run in our CI, so a re-pin that breaks them fails the build.
- The HTTP endpoints the contract does not describe (sign-in, tickets) are still covered by the live
  test suite.
- If Hermes moves, renames or splits these files, the re-pin script fails and the vendored set is
  changed on purpose in that re-pin.
- `NOTICE` credits the vendored files, as it credited the contract.

## Alternatives

- **Keep generating our own types from the OpenRPC contract** (ADR 0003, in TypeScript). It keeps a
  generator to maintain and still leaves the channel and gateway client to port by hand.
- **Depend on a published Hermes package.** Hermes does not publish these files as a package.
- **Edit the vendored files where it suits us.** Every re-pin would have to redo the edits. Wrapping
  the client in our own code keeps the copy clean.
- **Track Hermes `main` without a pin.** Builds would break or change behaviour at random, as ADR 0003
  says.
