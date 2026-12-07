# Xolo

An Android client for [Hermes Agent](https://github.com/NousResearch/hermes-agent).

Named after the xoloitzcuintle, the Mexican companion dog said to guide souls between worlds.

> Early development (Phase 0: foundation). Nothing to install yet.

## Layout

| Folder | What |
|---|---|
| `android/` | The app (Kotlin, Jetpack Compose) |
| `plugin/` | Xolo's Hermes plugin (from Phase 2) |
| `relay/` | Xolo's push relay (from Phase 2) |
| `spec/` | Protocol contracts; `spec/hermes/` is Hermes' gateway contract, pinned |
| `docs/` | [Roadmap](docs/ROADMAP.md), [architecture](docs/ARCHITECTURE.md), designs, decisions and [how we work](docs/WORKFLOW.md) |

## Building

Needs JDK 17 or newer (Android Studio's bundled JDK works) and, for the app module, the Android SDK.

```sh
cd android
./gradlew check          # build and test everything
./gradlew :protocol:test # protocol layer only; needs no Android SDK
```

On Windows, point `JAVA_HOME` at Android Studio's JDK if your default Java is older:

```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
```

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for third-party material.
