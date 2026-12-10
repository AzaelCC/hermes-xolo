# ADR 0008: Package desktop pre-releases as DMG, NSIS and DEB

- **Status:** Proposed
- **Date:** 2026-12-10

## Context

[PRD 0001 R63–R64](../prd/0001-chat.md#release) calls for installable macOS, Windows and Linux
pre-releases. [ADR 0005](0005-one-typescript-app-expo-and-electron.md) sets Electron and the
shared Expo renderer. This release needs stable package identities, an install and uninstall path
and a tested baseline while Apple Developer Program membership is deferred.

## Decision

We use electron-builder on native GitHub Actions runners to package the staged Xolo desktop app.
We ship an Apple silicon DMG with an ad hoc-signed app, an unsigned per-user Windows x64 NSIS
installer and an Ubuntu x64 DEB. The desktop app ID is `dev.xolo.app` and the Debian package is
`xolo`. GitHub Actions publishes the verified packages as described in
[design 0009](../design/0009-first-pre-release.md#4-desktop-packages).

## Consequences

Install paths and package identities carry forward to later releases. The macOS app signature
meets Apple silicon's code-signing requirement without providing an identified publisher.
Gatekeeper and SmartScreen can prompt users. Where an OS policy blocks a build,
users need a build accepted by that policy. The DEB declares its dependencies and includes
an app-specific AppArmor profile so Electron can retain its sandbox on the supported Ubuntu
target. Additional architectures and distributions need their own installation checks.

## Alternatives

A signed MSIX or Developer ID-signed macOS build needs publisher credentials and a signing
service or program. A ZIP leaves installation to the user. An AppImage would widen Linux
distribution coverage and add FUSE and sandbox combinations to verify. Separate packaging
tools for each desktop OS would add toolchains to maintain for the same staged Electron app.
