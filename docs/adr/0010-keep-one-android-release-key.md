# ADR 0010: Keep one Android release signing key for Xolo

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

[PRD 0001 R63–R64](../prd/0001-chat.md#release) calls for an APK users can install from GitHub.
Android checks APK signatures and requires a compatible signing identity for an in-place
update. The version-tag workflow needs the key to sign release artifacts. The repository's
rules keep signing material out of Git history.
[Android app signing](https://developer.android.com/studio/publish/app-signing).

## Decision

We sign the `dev.xolo.app` release APK with one maintainer-controlled key. The maintainer holds an
encrypted backup of the keystore and its recovery information, and the signing step receives a copy
through GitHub's tag-restricted `android-release` environment. CI verifies the result against
the public certificate fingerprint before upload.
[Design 0009](../design/0009-first-pre-release.md#5-android-package).

## Consequences

Later APKs with a higher version code and the same identity can update this package in place.
Losing the key can strand existing installs. Keep a tested backup and make a separate decision
about key custody or rotation before adopting a store signing service. Development installs
with the same application ID and a different signing key cannot upgrade to this APK in place.
The fresh-install walk starts without a development install.

## Alternatives

The Expo template's debug key is intended for development. Generating a fresh release key on
each runner breaks updates. A hosted signing and build service is possible but adds a
separate account and key custody workflow to this GitHub-based release.
