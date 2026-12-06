# Working on Xolo

Read this before changing anything. It applies to people and coding agents alike.

Xolo is an Android client for [Hermes Agent](https://github.com/NousResearch/hermes-agent). The
design and the reasons behind it are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): read the
sections that touch your task first. If your change contradicts that document, stop and raise it on
the issue instead of working around it. Decisions live in that file, not in issue threads.

## Picking up work

- Work is tracked in GitHub issues. An issue labelled `agent-ready` has a complete brief: goal,
  scope, acceptance criteria and the command that proves it is done.
- One issue, one branch, one pull request. Branch name: `<issue number>-<short-slug>`.
- Stay inside the issue's scope. Anything else you notice goes into a new issue, not into the PR.
- If the brief is missing something you need to decide, ask on the issue rather than guessing.

## Building and testing

All Gradle commands run from `android/`. JDK 17 or newer is required; on Windows use Android
Studio's bundled JDK:

```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
```

| Command | What it does | Needs Android SDK |
|---|---|---|
| `./gradlew check` | Build, unit tests and lint for every module | Yes |
| `./gradlew :protocol:check :codegen:check` | The pure-Kotlin modules only | No |
| `./gradlew :app:assembleDebug` | Debug APK | Yes |

CI (`.github/workflows/ci.yml`) runs `./gradlew check :app:assembleDebug` on every push and PR. A PR
is mergeable only when CI is green.

## Rules

- **Warnings fail the build** (`allWarningsAsErrors`). Fix the cause; do not suppress it unless the
  suppression is narrow and has a comment saying why.
- **Pure-Kotlin modules use explicit API mode.** Every public declaration states its visibility.
  Keep things `internal` unless another module needs them.
- **Never edit `spec/hermes/` by hand.** Re-pin with
  `python scripts/update_hermes_contract.py <path to a hermes-agent checkout>` and commit the
  contract and `contract.properties` together, along with whatever the new contract breaks.
- **Generated code is not checked in.** `:codegen` writes it to `build/generated/` at build time. If
  the generator cannot express a schema it must fail, not guess.
- **Dependencies point downward:** `:app` → `:feature-*` → `:data` → `:hermes-client` → `:protocol`.
  Pure-Kotlin modules never depend on Android. New modules are created when their first real code
  lands.
- **The UI never sees secrets.** Passwords, tokens and tickets stay in `:hermes-client` and `:data`.
- **Versions live in `android/gradle/libs.versions.toml`.** Shared build logic lives in
  `android/build-logic/`, not in module build files.
- **Hermes only.** Do not use kaishi00's Conduit plugin, relay, route names, tool names, URL scheme
  or branding. Code ported from Hermes (MIT) is credited in `NOTICE` and in a comment naming the
  source file.
- **Tests come with the change.** Pure logic gets JVM unit tests; time-dependent code uses
  `kotlinx-coroutines-test` virtual time, never real sleeps.

## Pull requests

- Title: imperative, under 70 characters. Body: what changed, why, how it was verified, and
  `Closes #<issue>`.
- Keep commits focused; do not reformat unrelated code.
- Do not merge your own PR. A maintainer reviews and merges.

## Reference material

- Hermes gateway clients written in TypeScript, useful when porting:
  `apps/shared/src/json-rpc-channel.ts` and `apps/shared/src/json-rpc-gateway.ts` in hermes-agent,
  at the commit pinned in `spec/hermes/contract.properties`.
- The Conduit iOS and desktop clients were the reference for the first port. Use them to understand
  behaviour, not as a feature list to copy.
