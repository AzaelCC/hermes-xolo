# ADR 0014: Carry REST refusal codes on Hermes errors

- **Status:** Accepted
- **Date:** 2026-12-26

## Context

Design 0004 §7 maps the host's answers to session-edit actions to fixed reasons and messages
(`revision_conflict`, `session_busy`, `runtime_draining`, and others). Hermes Agent's REST routes
put that refusal code in the JSON body's `detail` string, alongside an HTTP status shared by
several refusals: a 409 can be a retryable conflict, a busy session, or an admission conflict.
Design 0001 §3.5's `HermesErrorDetail` for `unexpected` and `server` carries only the status, so
the UI runtime cannot tell them apart. Passing the body's `detail` through unchanged is not safe:
a prose detail can echo request content or credentials, while the UI needs only the code.

## Decision

We add an optional `code` string to `HermesErrorDetail`'s `unexpected` and `server` details. The
client fills it from a REST error body's string `detail` only when that detail is a single
identifier (`^[a-z][a-z0-9_]{0,63}$`). Prose details are never carried, and error messages stay as
they were. The code crosses the desktop IPC bridge with the rest of the plain error detail.

## Consequences

Callers such as `SessionActions` can distinguish retryable conflicts from busy or other refusals
without seeing the response body, and no host prose or echoed secret enters an error. A future
caller that needs a human-readable host message must map it to its own fixed text or extend this
decision; it cannot read the body through `HermesErrorDetail`. Tests cover code extraction, the
bridge round-trip and the refusal mapping.

## Alternatives

- Keep only the HTTP status: a 409 conflict cannot be told from `session_busy` or
  `admission_conflict`, so the action cannot decide whether to retry.
- Carry the raw `detail` string: it may echo the user's title or credentials into an error that
  crosses IPC.
- Add one error kind per session-route refusal: it couples the platform-free client to the
  session API and does not cover future routes' codes.
