# Xolo

A client for [Hermes Agent](https://github.com/NousResearch/hermes-agent) on iPhone, iPad, Android,
Windows, macOS and Linux.

Named after the xoloitzcuintle, the Mexican companion dog said to guide souls between worlds.

> Early development (Phase 0: foundation). Nothing to install yet.

Xolo is one TypeScript app: Expo and React Native on phones and tablets, and the same app built with
react-native-web and packaged in Electron on desktop. It talks to Hermes Agent through Hermes
Agent's own TypeScript client code, pinned to a commit. Why it is built this way:
[ADR 0005](docs/adr/0005-one-typescript-app-expo-and-electron.md).

## Layout

| Folder | What |
|---|---|
| `apps/` | The Expo app (every screen) and the Electron shell for desktop |
| `packages/` | Platform-free TypeScript: Hermes Agent's client files (vendored), the host client, on-device data |
| `plugin/` | Xolo's Hermes Agent plugin (from Phase 2) |
| `relay/` | Xolo's push relay (from Phase 2) |
| `spec/` | Contracts; `spec/hermes/` pins the Hermes Agent commit we build against |
| `docs/` | [Roadmap](docs/ROADMAP.md), [architecture](docs/ARCHITECTURE.md), designs, decisions and [how we work](docs/WORKFLOW.md) |

`apps/` and `packages/` arrive with [#28](https://github.com/AzaelCC/xolo-archive/issues/28), which also
deletes `android/`, the retired Kotlin app.

## Running it

You need Node.js 26 and pnpm 12. From the repo root:

```sh
pnpm install
pnpm check                            # type-check, lint and unit tests
pnpm --filter @xolo/desktop start     # the desktop app
```

On a phone or tablet, Xolo runs as an Expo dev build (Expo Go cannot load its native module):

```sh
pnpm --filter @xolo/app exec expo run:android --device   # needs the Android SDK
pnpm --filter @xolo/app exec expo run:ios --device       # needs a Mac with Xcode
```

[AGENTS.md](AGENTS.md) has the full list of commands and the rules for contributing.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for third-party material.
