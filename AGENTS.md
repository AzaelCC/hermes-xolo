# Working on Xolo

Read this before changing anything. It applies to people and coding agents alike. The full process
behind it is in [docs/WORKFLOW.md](docs/WORKFLOW.md).

Any coding agent can use these skills. Read the file and follow it from the repository root.

- [progress](.agent-workflow/skills/progress/SKILL.md): where the project stands.
- [planner](.agent-workflow/skills/planner/SKILL.md): decide what comes next, write and slice the
  work.
- [dispatch](.agent-workflow/skills/dispatch/SKILL.md): run a batch of ready issues with several
  workers at once.
- [ramble](.agent-workflow/skills/ramble/SKILL.md): turn rough notes into a
  short prompt for another agent using this repository's terms.

Xolo is a client for [Hermes Agent](https://github.com/NousResearch/hermes-agent) on iPhone, iPad,
Android, Windows, macOS and Linux: one TypeScript app, built with Expo for mobile and packaged in
Electron for desktop ([ADR 0005](docs/adr/0005-one-typescript-app-expo-and-electron.md)).

"Hermes" is also the name of React Native's JavaScript engine. In docs, code and commits, call the
server "Hermes Agent" or "the host", and the engine "the Hermes engine".

## Where things are

| You need | Read |
|---|---|
| What to do | Your task issue on GitHub |
| How to build it | The design section your task names, in [docs/design/](docs/design/) |
| Why it is that way | The ADRs that section links, in [docs/adr/](docs/adr/) |
| The system as it is today | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| How a screen should look, and how to check it | [docs/DESIGN.md](docs/DESIGN.md) |
| Where the project is going | [docs/ROADMAP.md](docs/ROADMAP.md) |
| How a PR is reviewed | [docs/REVIEW.md](docs/REVIEW.md) |

Decisions live in those files, not in issue threads: if a thread settles something, record it in the
PR that acts on it, as a Proposed ADR or an edit to the design. If your change contradicts a design
or an ADR, stop and raise it on the issue instead of working around it.

## Picking up work

- Take an open issue labelled `agent-ready` that no other issue blocks (GitHub shows "blocked by"
  on the issue). Its brief has the goal, the design section, the scope, acceptance criteria and the
  command that proves it is done.
- A `spike` is different: it is time-boxed, and its output is a design section or an ADR, not
  production code.
- One issue, one branch, one pull request. Branch name: `<issue number>-<short-slug>`; how to
  branch is under [Git](#git).
- Check that nobody has it: no open PR linked to the issue, and nothing printed by
  `git ls-remote --heads origin "<issue>-*"`. If there is something, leave it alone unless you were
  asked to continue it.
- Stay inside the issue's scope. Anything else you notice goes into a new issue, not into the PR.

## Tracking

Status lives on GitHub and follows from what you do there. Do not edit labels other than
`decision`, and do not write task lists or status into repo files.
The project board moves itself too: do not move its cards.

1. As soon as you start, push your branch and **open a draft PR** whose body contains
   `Closes #<issue>`. That links the PR to the issue and shows the task is taken.
   On the board, the card moves to In Progress.
2. When you need a decision only the maintainer can make, ask in one place only:
   - if someone is in your session, ask them there, and post nothing on GitHub yet;
   - if you run unattended, or the work cannot continue and nobody answers in the session, ask on
     the issue and add the `decision` label.

   Stop if the work cannot continue without the answer. Once you have it, record it in one comment
   on the issue: the question, the answer and the reason, without private details. Any design edit
   or ADR the answer calls for goes in your PR, as usual.
3. When you take a decision the design did not cover and that would be costly to reverse, add an
   ADR with status **Proposed** to your PR (template in `docs/adr/TEMPLATE.md`, plus a line in
   `docs/adr/README.md`).
4. When you are stuck, or the task turns out to be wrong, leave the PR as a draft, explain on the
   issue and add the `decision` label, so the task can be re-sliced. Do not work around it.
5. When you are done, **mark the PR ready for review** (`gh pr ready <pr>`) and wait
   for CI to pass. Treat any feedback by severity ([REVIEW.md](docs/REVIEW.md#3-severity)).
6. **Wait for the review and act on it** before you finish:
   - Wait for the `review` job. Right after a push the new commit has no review yet,
     and right after `gh pr ready` the draft-time one still shows as skipped, so `--watch`
     alone would return at once. First wait, for at most ten minutes, until it shows
     something else:

     ```shell
     for i in $(seq 40); do
       b=$(gh pr checks <pr> --json name,bucket -q '.[] | select(.name == "review") | .bucket')
       [ -n "$b" ] && [ "$b" != skipping ] && break
       sleep 15
     done
     gh pr checks <pr> --watch
     ```

     If no review shows up in that time, say so on the PR and stop. A review cancelled by a
     newer push is not a result: wait for the newer one;
   - a `review` check that fails because this PR changes `.github/workflows/claude-review.yml` is
     expected. The workflow refuses to review its own changes. Say so on the PR and stop.
     The first PR after this one merges is reviewed with the new file.
   - `gh pr view <pr> --comments` shows the summary, and
     `gh api repos/{owner}/{repo}/pulls/<pr>/comments` shows the inline comments;
   - each finding is labelled ([docs/REVIEW.md](docs/REVIEW.md#3-severity)): fix every
     `blocking` one in new commits; fix each `should-fix` one or reply saying why not;
   - judge each `nit` on its merits: fix it when it takes minutes and stays inside the task's
     scope. Leave the rest, then, once per review, post one comment on the PR listing each nit
     of that review you left and why, one line each ("not worth it: …", "out of scope, opened
     #…"). A concern outside the task goes into a new issue, as usual. Never leave a nit without
     saying so: if you would rather fix it, fix it;
   - push the fixes together. Wait for re-review after each push until the latest review
     flags nothing new and CI is green. A finding that
     comes back after you answered it is left for the maintainer.

**Then see who merges it**, in [REVIEW.md](docs/REVIEW.md#6-who-merges). If that is you, merge it the
way that section says. If not, stop there and say who it waits for.

## Git

Several agents may work at the same time, so each one works in its own copy of the repo and only
ever on its own branch.

GitHub enforces three rules, all on `main`: it changes only through a pull request whose CI is
green, it cannot be force-pushed, and it cannot be deleted. It enforces nothing else (not other
branches, not who merges), so the rest of this section and the **Never** list below stay rules you
keep yourself.

**Start** from a fresh `main`, in a working copy nobody else is using:

```shell
git fetch origin
# Local agent: a worktree next to the main checkout
git worktree add --no-track ../xolo-<issue> -b <issue>-<short-slug> origin/main
# Cloud agent (its own clone already): a plain branch
git switch --no-track -c <issue>-<short-slug> origin/main
# First push, from inside the working copy: name the branch, never HEAD
git push -u origin <issue>-<short-slug>
```

`--no-track` matters: without it the branch tracks `main`, a plain `git push` fails, and git's
error message suggests a command that pushes to `main`. If you ever see that suggestion, do not
follow it; push with `git push -u origin <issue>-<short-slug>`. Always name the branch: `HEAD`
is whatever is checked out, and in a folder still on `main` that is `main`.

Never work in a folder another agent or the maintainer is using. A new worktree shares nothing
built: run `pnpm install` in it first. A dev server you start there (Metro, Electron) needs a port
no other working copy is using. A phone or emulator connected to the maintainer's Mac is shared:
only one agent may use it at a time.

**While working:**

- Commit messages: an imperative subject under 72 characters, then a blank line and the why.
- Catch up with `main` by merging it into your branch (`git fetch origin` then
  `git merge origin/main`): before marking the PR ready, and whenever GitHub reports a conflict.
  Do not rebase a branch you have pushed.
- In files many tasks touch (the `package.json` files, `pnpm-workspace.yaml`, `NOTICE`,
  `docs/ARCHITECTURE.md`), add lines in their sorted place and never reorder or reformat existing
  ones, so parallel changes rarely conflict.
- Never merge `pnpm-lock.yaml` by hand. On a conflict, take `main`'s copy
  (`git checkout origin/main -- pnpm-lock.yaml`) and run `pnpm install` to regenerate it.

**Never:**

- push to `main`, force-push (`--force`, `-f`, `--force-with-lease`), or push to another task's
  branch;
- merge a PR that [REVIEW.md](docs/REVIEW.md#6-who-merges) does not give to you, or merge in any
  other way than the one it describes;
- commit generated code, `node_modules`, signing material or any secret.

**After the merge** GitHub deletes the branch. Remove your worktree:
`git worktree remove ../xolo-<issue>`.

## Definition of done

- Every acceptance criterion in the issue is met and its verify command passes.
- Tests come with the change.
- CI is green.
- Every finding of the PR review is fixed or answered on the PR.
- `docs/ARCHITECTURE.md` is updated in the same PR if the change alters how the system works.
- Any Proposed ADR in the PR is accepted or removed before merge.
- Nothing outside the task's scope.

## Improving the workflow

The process itself (this file, the skills, the templates, the docs behind them) comes from a kit,
the `kit.source` repository in `.github/agent-workflow.json`, and improves through use. While you
work, notice where it got in the way: a bug, a gap, an unclear instruction, a step that could be
easier next time, or something the maintainer says about how the work is run. Do not stop the task
for it.

At the end of the session, suggest each one worth an issue in that repository in a few lines: what
happened, what it cost, and a possible improvement. Suggest only what you ran into, and if there is
nothing, say nothing. The maintainer decides whether to open it: never open one there without their
yes, and leave out private details of this project. If a coordinator started you, put it in your
report to them instead; if nobody is in your session, in a comment on your PR. What
only this project needs is an ordinary issue here.

## Building and testing

You need Node.js 26 and pnpm 12. Run every command from the repo root.

| Command | What it does | Needs |
|---|---|---|
| `pnpm check` | Type-check, lint and unit tests for every package | |
| `pnpm install` | Installs the workspace | |
| `pnpm bundle` | Bundles the app for web, Android and iOS, as a release would | |
| `pnpm test:live` | The live suite against a real Hermes Agent ([design 0001 §9](docs/design/0001-hermes-client.md#9-testing)); arrives with that task | `XOLO_LIVE_URL`, `XOLO_LIVE_TOKEN` |
| `pnpm hermes:repin <checkout>` | Re-pins the vendored Hermes Agent files ([spec/hermes/](spec/hermes/README.md)) | A hermes-agent checkout |
| `pnpm hermes:verify` | Checks the vendored files against the pin | Network |
| `pnpm --filter @xolo/desktop start` | Builds the app for the web and runs it in Electron | |
| `pnpm --filter @xolo/app exec expo run:android --device` | Dev build on an Android device over USB | Android SDK |
| `pnpm --filter @xolo/app exec expo run:ios --device` | Dev build on an iPhone or iPad | A Mac with Xcode |

CI (`.github/workflows/ci.yml`) runs `pnpm check`, `pnpm bundle` and `pnpm hermes:verify` on Linux
for every push and PR. A PR is mergeable only when CI is green. Run the CI workflow by hand with
"all_os" to check Windows and macOS too. The iOS build (`.github/workflows/ios.yml`) runs on a macOS
runner by hand, for release tags and on PRs that change the workflow, because its minutes cost ten times as much ([ADR 0005](docs/adr/0005-one-typescript-app-expo-and-electron.md),
Spike results item 8).

## Layout

```
packages/hermes-vendored   @xolo/hermes-vendored   Hermes Agent's client files, copied unchanged (ADR 0006)
packages/hermes-client     @xolo/hermes-client     connect, sign in, stay connected (design 0001)
packages/data              @xolo/data              documents, repositories, AppApi (design 0002 §3–§6)
apps/app                   @xolo/app               the Expo app: every screen, the mobile adapters
apps/desktop               @xolo/desktop           Electron: main, preload, the desktop adapters
```

The screens are written once, in `apps/app`. Its react-native-web build is the desktop renderer.

## Rules

- **Dependencies point downward:** `apps/*` → `@xolo/data` → `@xolo/hermes-client` →
  `@xolo/hermes-vendored`. A package never imports from an app. Packages are platform-free: no
  React Native, Expo, Electron, DOM or Node API. What a platform provides comes in through the
  adapter interfaces of design 0001 §3.6 and design 0002 §7.2, implemented in the apps.
- **All traffic to a host goes through `@xolo/hermes-client`.** No screen, store, app or other
  package calls `fetch` or opens a socket to a host. The cleartext policy depends on it: the
  platforms are configured to allow plain HTTP, and the client's check is the only gate.
- **The UI never sees secrets.** Passwords, tokens, tickets and secret header values are wrapped in
  `Secret` and stay in the trusted runtime ([design 0001 §8](docs/design/0001-hermes-client.md#8-security-and-privacy)).
  They never reach UI state, stores, logs, error messages or `toString()`. On desktop they exist
  only in Electron's main process.
- **Strict TypeScript, and errors fail the build.** `strict` is on in every package. Type errors and
  lint warnings fail `pnpm check`. `@ts-ignore` is not used; an `@ts-expect-error` or a lint
  suppression is narrow and has a comment saying why.
- **No shadowed names** (`no-shadow`): Metro's web minifier bound a shadowed parameter to the wrong
  variable in the spike.
- **Never detect the platform from the user agent.** iPadOS's WebView reports a Mac. Use React
  Native's `Platform`, or what the desktop preload reports.
- **Builds start clean.** CI and release builds never reuse a native build folder or a bundler
  cache from an earlier build: a reused Gradle cache shipped a stale stylesheet in the spike. The
  native `android/` and `ios/` projects inside `apps/app` are generated by `expo prebuild` and not
  checked in.
- **Native code is thin.** Swift and Kotlin live only in our Expo modules under `apps/app`. Each
  module has a TypeScript interface and its own tests.
- **The desktop renderer is sandboxed,** with context isolation on, no Node integration, and loads
  from `app://xolo`. It reaches main only through the preload's bridge.
- **Never edit the vendored Hermes files or `spec/hermes/` by hand**
  ([ADR 0006](docs/adr/0006-vendor-hermes-typescript.md)). Re-pin only with `pnpm hermes:repin`, and
  commit the new files and `contract.properties` with whatever the new code breaks. Code that wraps
  or extends the vendored client lives in our own packages. `exactOptionalPropertyTypes` stays off
  wherever the vendored files are type-checked.
- **Hermes Agent only** ([ADR 0002](docs/adr/0002-depend-on-hermes-only.md)). Do not use kaishi00's
  Conduit plugin, relay, route names, tool names, URL scheme or branding. Code copied or ported from
  Hermes Agent (MIT) is credited in `NOTICE` and, when ported, in a comment naming the source file.
- **Tests come with the change.** Pure logic gets Vitest unit tests. Time-dependent code uses fake
  timers, never real sleeps.
- **Expo packages are added with `expo install`,** so their versions match the Expo SDK.

## Pull requests

- Title: imperative, under 70 characters. Body (the template asks for it): what changed, why, how
  it was verified, and `Closes #<issue>`.
- Keep commits focused; do not reformat unrelated code.
- PRs are squash-merged by whoever [REVIEW.md](docs/REVIEW.md#6-who-merges) names. The PR title
  becomes the commit subject on `main`, and your branch history does not need tidying.
- Outside contributors send PRs from forks ([CONTRIBUTING.md](CONTRIBUTING.md)). CI runs on one
  once the maintainer approves the workflow run.
- The configured review does not run on fork PRs. `claude-review.yml`
  skips forks. To have it reviewed, the maintainer reads its diff, then pushes its commits to a
  branch of this repository and opens a PR from there, which is reviewed like any other. A PR from
  such a branch runs its own workflow files with the repository's secrets, so the maintainer does
  not push one that changes `.github/`, `.agent-workflow/`, `.claude/`, the package manifests,
  `scripts/` or the agent instructions ([WORKFLOW.md](docs/WORKFLOW.md#6-review-and-merge)).

## Reference material

- Hermes Agent's source at the commit pinned in `spec/hermes/contract.properties`. The designs cite
  the files that matter for each part.
- Hermes Desktop (`apps/desktop` in hermes-agent) solves the same problems in Electron: the IPC
  split, reconnect and resync, rich content. Read it to understand behaviour.
- The spike's prototype, at the tag
  [`spike-22-prototype`](https://github.com/AzaelCC/hermes-xolo/tree/spike-22-prototype/spike), shows
  working settings for Metro, Electron and the native modules. Its app code is throwaway.
- The Conduit clients were the reference for the first port. Use them to understand behaviour, not
  as a feature list to copy.
