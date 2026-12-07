# ADR 0003: We generate gateway types from Hermes' OpenRPC contract, pinned to a commit

- **Status:** Superseded by [0006](0006-vendor-hermes-typescript.md)
- **Date:** 2026-12-06

## Context

The Hermes gateway speaks JSON-RPC over a WebSocket with hundreds of methods, events and server
requests. Hermes generates `gateway-contract.openrpc.json` from its own Pydantic models. Hand-written
Kotlin types would drift from the server silently, and a silently mistyped field is worse than a
build failure.

## Decision

We vendor the contract into `spec/hermes/`, record the hermes-agent commit it came from in
`contract.properties`, and generate Kotlin types and typed method descriptors from it at build time
(`:codegen`). Generated code is not checked in. A schema construct the generator cannot express
fails the build. Re-pinning is done only with `scripts/update_hermes_contract.py`, in a commit that
also fixes whatever the new contract breaks.

## Consequences

- Contract changes arrive on purpose, as one reviewable commit, never by surprise.
- Decoding is forward-compatible by rule: unknown fields are ignored, unknown enum values decode to
  `UNRECOGNIZED`, and an event that fails to decode is reported rather than killing the connection.
- The HTTP endpoints Hermes does not describe in the contract (sign-in, tickets) are covered by the
  live test suite instead.
- The generator has to grow with the contract.

## Alternatives

- **Hand-written types**: drift without warning.
- **Untyped JSON everywhere**: every caller re-implements decoding, and mistakes surface at runtime.
- **Tracking Hermes `main` without a pin**: builds would break or change behaviour at random.
