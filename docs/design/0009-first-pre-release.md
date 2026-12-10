# Design 0009: First pre-release

- **Status:** Draft
- **Feature issue:** [#22](https://github.com/AzaelCC/hermes-xolo/issues/22)
- **PRD:** [0001](../prd/0001-chat.md#release)
- **Decisions:** [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md)

Sections are numbered so tasks can point at them. Once Implemented this document is frozen. The
current state of the system is in [ARCHITECTURE.md](../ARCHITECTURE.md).

## 1. Context and goals

- **R63.** CI builds an Android APK and desktop packages for macOS, Windows and Linux from a
  clean checkout of a version tag and publishes them on GitHub Releases with installation notes.
- **R64.** Each published build installs on a device that has never had Xolo, adds a host, signs in
  and exchanges messages.

Phase 1 tests iOS with development builds. TestFlight and App Store distribution wait until the
Apple Developer Program is revisited. This design adds release infrastructure and uses the app
screens specified by [design 0003](0003-design-language.md) for the installation walk.
