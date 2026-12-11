# Xolo

A client for [Hermes Agent](https://github.com/NousResearch/hermes-agent) on iPhone, iPad, Android,
Windows, macOS and Linux.

Named after the xoloitzcuintle, the Mexican companion dog said to guide souls between worlds.

> **Pre-alpha. There is no release: no installer, no store build, nothing to download.** You build
> it yourself, as described below. Expect rough edges and breaking changes.

Xolo is an independent project. It is not affiliated with, endorsed by or sponsored by Nous
Research, the makers of Hermes Agent. You bring your own Hermes Agent host; Xolo is the app you
reach it with.

## Where it stands

Phase 0, the foundation, is done: Xolo can add a Hermes Agent host, sign in through the browser or
with a session token, list its sessions, open one, send a message and stream the reply, and it
recovers the open conversation after the connection drops. Phase 1, chat, is under way. The
[roadmap](docs/ROADMAP.md) says what each phase is for and what comes after.

Xolo is built and tested against the Hermes Agent commit pinned in
[spec/hermes/contract.properties](spec/hermes/contract.properties). Other versions may work; they
are not checked.

## How it is built

Xolo is one TypeScript app: Expo and React Native on phones and tablets, and the same app built
with react-native-web and packaged in Electron on desktop. It talks to Hermes Agent through Hermes
Agent's own TypeScript client code, pinned to a commit. Why it is built this way:
[ADR 0005](docs/adr/0005-one-typescript-app-expo-and-electron.md).

| Folder | What |
|---|---|
| `apps/` | The Expo app (every screen) and the Electron shell for desktop |
| `packages/` | Platform-free TypeScript: Hermes Agent's client files (vendored), the host client, on-device data |
| `plugin/` | Xolo's Hermes Agent plugin (from Phase 2) |
| `relay/` | Xolo's push relay (from Phase 3) |
| `spec/` | Contracts; `spec/hermes/` pins the Hermes Agent commit we build against |
| `docs/` | The documents listed [below](#documentation) |

## Build and run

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

The table under [Building and testing](AGENTS.md#building-and-testing) in AGENTS.md lists every
command, what it needs and what CI runs.

## Documentation

| You want | Read |
|---|---|
| Where the project is going | [docs/ROADMAP.md](docs/ROADMAP.md) |
| How the system fits together today | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| How a part is built | [docs/design/](docs/design/) |
| Why it is built that way | [docs/adr/](docs/adr/) |
| How work is planned and reviewed | [docs/WORKFLOW.md](docs/WORKFLOW.md) and [docs/REVIEW.md](docs/REVIEW.md) |
| How to run the tests against a real Hermes Agent | [docs/LIVE_TESTS.md](docs/LIVE_TESTS.md) |

## Contributing and security

Bug reports and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) says how. To report a
vulnerability, follow [SECURITY.md](SECURITY.md) and do not open a public issue.

## License

MIT. See [LICENSE](LICENSE), and [NOTICE](NOTICE) for third-party material.
