# ADR 0002: We depend on Hermes and nothing else on the server side

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Xolo started as a port of the Conduit iOS and desktop clients by kaishi00. Those clients rely on
kaishi00's own Hermes plugin, push relay (`push.milim.dev`), route namespace, tool names and
`conduit://` URL scheme. Any of those can change or disappear without notice, and none of them is
needed for what Hermes core already offers.

## Decision

We use Hermes core and its published plugin API only. Where core cannot do something (today: push
notifications), we write our own plugin and relay under the Xolo name. We use none of kaishi00's
plugin, relay, namespace, tool names, URL scheme or branding. Code we port from MIT-licensed sources
is ported deliberately and credited in `NOTICE` and in the ported file.

## Consequences

- Xolo keeps working however third-party ecosystems evolve; only Hermes itself can break us, and
  that is guarded by the pinned contract ([ADR 0003](0003-generate-contract-from-pinned-spec.md))
  and the live test suite.
- Features that Conduit gets from its plugin (push first of all) cost us our own plugin and relay.
- The iOS and desktop clients remain useful as references for behaviour, not as a feature list.

## Alternatives

- **Reuse kaishi00's plugin and relay**: faster push in the short term, but a dependency we do not
  control, and a product shaped by someone else's roadmap.
