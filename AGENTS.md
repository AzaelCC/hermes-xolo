# Working on Xolo

Read this before changing anything. It applies to people and coding agents alike. The full process
behind it is in [docs/WORKFLOW.md](docs/WORKFLOW.md).

Xolo is an Android client for [Hermes Agent](https://github.com/NousResearch/hermes-agent).

## Where things are

| You need | Read |
|---|---|
| What to do | Your task issue on GitHub |
| How to build it | The design section your task names, in [docs/design/](docs/design/) |
| Why it is that way | The ADRs that section links, in [docs/adr/](docs/adr/) |
| The system as it is today | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Where the project is going | [docs/ROADMAP.md](docs/ROADMAP.md) |

Decisions live in those files, not in issue threads: if a thread settles something, record it in the
PR that acts on it, as a Proposed ADR or an edit to the design. If your change contradicts a design
or an ADR, stop and raise it on the issue instead of working around it.

## Picking up work

- Take an open issue labelled `agent-ready` that no other issue blocks (GitHub shows "blocked by"
  on the issue). Its brief has the goal, the design section, the scope, acceptance criteria and the
  command that proves it is done.
- A `spike` is different: it is time-boxed, and its output is a design section or an ADR, not
  production code.
- One issue, one branch, one pull request. Branch name: `<issue number>-<short-slug>`.
- Stay inside the issue's scope. Anything else you notice goes into a new issue, not into the PR.

## Tracking

The project board updates itself from what you do on GitHub. Do not move cards, do not edit labels
other than `decision`, and do not write task lists or status into repo files.

1. As soon as you start, push your branch and **open a draft PR** whose body contains
   `Closes #<issue>`. That links the PR and moves the card to In Progress.
2. When you need a decision only the maintainer can make, ask on the issue and add the `decision`
   label. Stop if the work cannot continue without the answer.
3. When you take a decision the design did not cover and that would be costly to reverse, add an
   ADR with status **Proposed** to your PR (template in `docs/adr/TEMPLATE.md`, plus a line in
   `docs/adr/README.md`).
4. When you are stuck, or the task turns out to be wrong, leave the PR as a draft, explain on the
   issue and add the `decision` label, so the task can be re-sliced. Do not work around it.
5. When you are done, **mark the PR ready for review**.

## Definition of done

- Every acceptance criterion in the issue is met and its verify command passes.
- Tests come with the change.
- CI is green.
- `docs/ARCHITECTURE.md` is updated in the same PR if the change alters how the system works.
- Any Proposed ADR in the PR is accepted or removed before merge.
- Nothing outside the task's scope.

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
- **All traffic to a host goes through `:hermes-client`.** No other module opens HTTP connections or
  sockets to a host; the cleartext policy depends on it.
- **The UI never sees secrets.** Passwords, tokens and tickets stay in `:hermes-client` and `:data`,
  wrapped in `Secret`, and never appear in logs, exception messages or `toString()`.
- **Versions live in `android/gradle/libs.versions.toml`.** Shared build logic lives in
  `android/build-logic/`, not in module build files.
- **Hermes only** ([ADR 0002](docs/adr/0002-depend-on-hermes-only.md)). Do not use kaishi00's
  Conduit plugin, relay, route names, tool names, URL scheme or branding. Code ported from Hermes
  (MIT) is credited in `NOTICE` and in a comment naming the source file.
- **Tests come with the change.** Pure logic gets JVM unit tests; time-dependent code uses
  `kotlinx-coroutines-test` virtual time, never real sleeps.

## Pull requests

- Title: imperative, under 70 characters. Body (the template asks for it): what changed, why, how
  it was verified, and `Closes #<issue>`.
- Keep commits focused; do not reformat unrelated code.
- Do not merge your own PR. The maintainer reviews and merges.

## Reference material

- Hermes source at the commit pinned in `spec/hermes/contract.properties`. The designs cite the
  files that matter for each part; the TypeScript gateway clients
  (`apps/shared/src/json-rpc-channel.ts`, `apps/shared/src/json-rpc-gateway.ts`) are the reference
  for porting.
- The Conduit iOS and desktop clients were the reference for the first port. Use them to understand
  behaviour, not as a feature list to copy.
