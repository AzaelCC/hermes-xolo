# @xolo/hermes-vendored

Hermes Agent's gateway client, copied unchanged from `apps/shared/src` in
[hermes-agent](https://github.com/NousResearch/hermes-agent) at the commit pinned in
[`spec/hermes/contract.properties`](../../spec/hermes/contract.properties), with Hermes Agent's own
tests for it. MIT, Copyright (c) 2025 Nous Research; see [NOTICE](../../NOTICE).

Never edit `src/` by hand ([ADR 0006](../../docs/adr/0006-vendor-hermes-typescript.md)). Re-pin with
`pnpm hermes:repin <path to a hermes-agent checkout>`; CI runs `pnpm hermes:verify`, which fails
if `src/` differs from Hermes Agent at the pinned commit. Code that wraps or extends the client goes
in `@xolo/hermes-client`.
