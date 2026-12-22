# How work happens on Xolo

This is how we plan, decide, slice and build. It applies to the maintainer, to the planner,
and to coding agents. [`AGENTS.md`](../AGENTS.md) is the short version agents read before every task; this page is the full picture.

## The rule behind everything: one home per question

Durable thinking lives in the repo, where it is reviewed as a diff and readable offline. Live state
lives on GitHub, where it changes without commits. Files and GitHub point at each other; neither
copies the other.

| Question | Answered by | Where |
|---|---|---|
| Where are we on the roadmap? | Roadmap, milestone progress | [`docs/ROADMAP.md`](ROADMAP.md), GitHub milestones |
| Why are we building this? | PRD | [`docs/prd/`](prd/) |
| How will we build it? | Design doc | [`docs/design/`](design/) |
| What should a screen look like? | The approved mockups, next to their design; the rules every screen keeps | [`docs/design/`](design/), [`docs/DESIGN.md`](DESIGN.md) |
| Why this choice and not another? | ADR | [`docs/adr/`](adr/) |
| What does the system look like now? | Architecture | [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) |
| What exactly do I do next? | Task issue | GitHub issues |
| What got done? | Closed issues, merged PRs | GitHub milestones |
| How do I work here? | Contributor guide | [`AGENTS.md`](../AGENTS.md) |

Two things follow from this:

- **No task lists or status in repo files.** Ticking a box in a file is a commit, two agents ticking
  boxes conflict, and the file drifts from the tracker within a week.
- **No designs or decisions in issue threads.** A thread is not reviewed as a diff and an agent
  working offline cannot read it. If a thread settles something, the PR that acts on it records it
  as a Proposed ADR or an edit to the design.

## Who does what

| Who | Role | Never |
|---|---|---|
| Maintainer | Sets direction, approves specs, reviews and merges PRs | Tracks status by hand |
| Planner | Drafts PRDs, designs and ADRs; slices work into issues; reviews agent PRs | Merges |
| Coding agents | Build one task each, with tests, and open a PR | Merge; leave the task's scope; track status by hand |
| Outside contributors | File bugs with the bug form; open PRs from a fork ([`CONTRIBUTING.md`](../CONTRIBUTING.md)) | Merge; start the configured review |
| CI | Builds, tests and lints every push and PR | (Nothing red is merged) |

## Documents

Each document starts with a status line. Templates are in each folder (`TEMPLATE.md`); files are
numbered (`0001-short-name.md`) and numbers are never reused.

| Document | Holds | Statuses | Edited after acceptance? |
|---|---|---|---|
| PRD | Problem, users, scope and non-goals, requirements, acceptance | Draft → Accepted → Shipped | Yes, until Shipped |
| Design doc | Components, interfaces, data flow, failure modes, security, tests, alternatives | Draft → Accepted → Implemented, or Superseded | Only to fix it before it is Implemented; frozen after |
| ADR | One decision: context, decision, consequences | Proposed → Accepted, or Superseded by NNNN | Never; a new ADR supersedes it |
| `ARCHITECTURE.md` | The system as it is today, linking the ADRs behind it | (always current) | In the same PR as the code that changes it |
| `ROADMAP.md` | Phases: goal, exit criteria, features | Per phase: Not started, In progress, Done | Through a PR the maintainer merges |
| Mockups | The screens the maintainer chose, as static HTML and PNG, in a folder named after their design (`docs/design/NNNN-name/`) | Approved with their design | Only while the design is Draft or Accepted |
| `DESIGN.md` | The rules every screen keeps, and how to check a screen | (always current) | Yes: a correction the maintainer gives twice becomes a rule |

One exception to the last column: an edit that only removes personal or installation details, or
repoints references after the repository moves, may change any document, whatever its status. The
PR says what changed. An installation detail is how one person's machines and network are arranged:
where a host runs, how it is reached, which tunnel, proxy or tailnet, which account or provider was
configured. What a result depends on stays: Hermes Agent's version, HTTPS or `wss`, the platform
and OS version, device models.

When each is needed:

- **PRD:** a feature with user-facing behaviour or a scope question. Infrastructure skips it.
- **Design doc:** work that spans several tasks or modules, that agents will build in parallel, or
  that touches the protocol, concurrency or security. A change that fits one task needs only its
  issue.
- **ADR:** a decision that is costly to reverse, or one an agent might "helpfully" undo.
- **Mockups:** a design that adds a screen or a visual pattern the app does not have yet. A screen
  assembled from existing components needs at most one mockup, or none if the design's text is
  enough.

## GitHub objects

| Object | Meaning |
|---|---|
| Milestone | One phase of `ROADMAP.md`. Its progress bar is the phase's progress. One more, **Maintenance**, is never closed: it holds tooling, CI and upkeep that no phase needs, so they don't count in a phase's progress |
| Feature issue (`feature`) | One slice of a PRD, demonstrable to the maintainer. Links its PRD and design; its tasks are sub-issues |
| Task issue (`task`) | One PR. Links the design section it implements |
| Bug (`bug`) | Filed with the bug form; becomes a normal task once reproducible |
| Spike (`spike`) | Time-boxed investigation; its output is a design section or an ADR, not production code |
| Blocked-by link | GitHub's native issue dependency. The only way ordering is recorded |

Labels: type (`feature`, `task`, `bug`, `spike`), readiness (`agent-ready`), needs the maintainer
(`decision`), and area (`area:*`).

## The lifecycle

```
1 Plan ─▶ 2 Shape ─▶ 3 Design ─▶ 4 Slice ─▶ 5 Build ─▶ 6 Review ─▶ 7 Wrap up ─▶ 8 Close phase
  agree     merge      mock it,    skim       draft PR   merge      feature     confirm
  phase     PRD        merge       issues     → ready    PR         closes      exit criteria
                       design
```

### 1. Plan a phase

A phase gets a section in `ROADMAP.md`: its goal, exit criteria (how we will know it is finished)
and the features it contains, each linked to its feature issue once it exists. It gets a milestone
of the same name.

### 2. Shape a feature: the PRD

The planner drafts `docs/prd/NNNN-name.md` in a PR. The maintainer edits it or merges it; **merging is
the approval**. Open questions in the PRD are answered before it is merged, or explicitly deferred.

### 3. Design it

The planner drafts `docs/design/NNNN-name.md`: components and module boundaries, the interfaces that
tasks share (named as they will be in code), data flow and state machines, failure modes, security,
the test strategy, and alternatives considered. Every decision that would be costly to reverse
becomes an ADR in the same PR. Sections are numbered so tasks can point at them. Merging makes the
design **Accepted**: agents build against it.

**Mock it first, for a feature with screens.** Agents fill every gap with the most average choice,
and taste is hard to put into words, so the look is settled by choosing, before the design is
written and before any code:

1. **In a session with the maintainer, never unattended.** Each round should take the maintainer
   minutes: they pick, mix or point at options rather than describe what they want.
2. **Options that really differ**, along named axes (layout, density, where things go), not one
   layout with small variations. Two or three per round.
3. **Static HTML on the real tokens** ([DESIGN.md](DESIGN.md)), laid out with flexbox and system
   fonts, so the build can match it. Show the options in a private design canvas when the session
   has one, and in local files only when it does not; only the chosen ones are committed. The agent
   renders every option and looks at it before the maintainer does
   ([DESIGN.md](DESIGN.md#designing-something-new)).
4. **Rounds as the feature needs them.** A feature that only uses existing components may need one
   mockup; a new pattern gets options; the app's whole look got three rounds (style tiles, then
   layouts of the signature screen, then a tuning board with a live contrast check, in spike #3).
5. **Commit the chosen mockups** in the design's PR, in `docs/design/NNNN-name/` (the HTML and a
   PNG rendered from it, light and dark), and record each round's choice on the design task. The
   committed HTML is a plain static page, without the design canvas's controls, and its renders are
   compared with what the maintainer chose before they are committed. The design cites them; where
   a mockup's exact value differs from a token, the token wins.

### 4. Slice it into tasks

The planner creates the feature issue and its task sub-issues. A task:

- is one PR, small enough for one agent session and about 30 minutes of review;
- names the design section it implements, and adds only what the design leaves open;
- names the mockup it must match, if it builds a screen;
- states what is in scope, what is out, the acceptance criteria and the command that proves it;
- is ordered with blocked-by links;
- lists the **shared files** it will edit, from the hotspot list below, so tasks that run at the
  same time never both restructure the same file;
- records its **assessment**: its size and how hard it is to get right (complexity), how much is
  left to decide (ambiguity) and how well tests prove it (verification), with what drives each,
  the risk, and what review should look at. The scales are in the planner skill
  (`.agent-workflow/skills/planner/SKILL.md`).

The assessment is made while slicing, because what it finds changes the slicing and the brief: an
L that splits along design sections becomes two tasks; ambiguity above low is settled in the brief
or the design; weak verification gets an acceptance criterion that makes a test cover the risk, or a
review focus that says where to look. When a design section a brief cites changes, the planner
re-checks its assessment along with the brief.

Hotspot files are the ones most tasks touch: the `package.json` files, `pnpm-workspace.yaml`,
`NOTICE` and `docs/ARCHITECTURE.md`. Adding sorted lines to them in parallel is fine (whoever
merges second catches up with `main`); reorganising one is a task of its own that runs alone.
`pnpm-lock.yaml` changes with every dependency but is never merged by hand: it is regenerated
(see the Git section of `AGENTS.md`). The planner reads the hotspot list from `hotspots` in
`.github/agent-workflow.json`: a change to the list goes there too.

Every feature ends with a **wrap-up task**: mark the design Implemented, reconcile
`ARCHITECTURE.md` with what was built, mark the PRD Shipped and post the
[retrospective](#7-wrap-up-the-feature).

**Definition of ready** (the `agent-ready` label): the brief is self-contained, every link
resolves on `main`, the verify command is stated, and the assessment is recorded with low
ambiguity. The label is about the brief, not timing: blocked-by links decide when a ready task can
start, so nobody relabels issues as blockers close. The maintainer skims new slices and can veto
any of them.

### 5. Build

The agent's loop:

1. Pick an open `agent-ready` task that nothing blocks.
2. Read `AGENTS.md`, the design section the task names, and the ADRs that section links.
3. With dispatch enabled, follow [Claiming work](../AGENTS.md#claiming-work) for every
   manual or dispatched start and handoff. Otherwise branch `<issue>-<slug>` from a fresh
   `origin/main` in an isolated copy (see Git in `AGENTS.md`), push and **open a draft PR
   with `Closes #<issue>`** straight away.
   The board moves the card to In Progress.
4. Build with tests; run the verify command. A task that changes a screen also **checks it by
   eye**, as [DESIGN.md](DESIGN.md#checking-your-screen) says: screenshots in light and dark on
   Electron and a phone build, and at the largest text size on the phone, next to the mockup if
   there is one, every difference fixed or explained.
5. When the specs do not cover something:
   - a question only the maintainer can answer: ask in the session if someone is there and
     answers, otherwise on the issue with `decision`; stop if the work cannot continue without it,
     and record the decision as [AGENTS.md](../AGENTS.md#tracking) directs;
   - a decision small enough to take: take it, and add a **Proposed** ADR to the PR;
   - work outside the task: open a new issue. It never goes into this PR.
6. **Mark the PR ready for review.**
7. **Wait for the review and act on it:** fix `blocking` findings, fix or answer `should-fix`
   ones on the PR, fix the `nit`s that are cheap and in scope, and push; one comment lists each
   nit left and why ([REVIEW.md](REVIEW.md#3-severity)). Each push automatically starts another review.
   Repeat until the latest one flags nothing new and CI is green. A finding
   that comes back after it was answered is left for the maintainer. The exact commands are in the
   Tracking section of `AGENTS.md`.

### 6. Review and merge

CI must be green.

Use the [merge tiers](REVIEW.md#merge-tiers) to report who should act. By default the
maintainer makes the final decision. Only an explicitly authorized integration
may carry out a delegated squash after the independent review and checks in REVIEW §8.

The PR review skips drafts. It starts automatically when the PR leaves draft and on every
push after that, following [REVIEW.md](REVIEW.md). Resolve findings before a merge decision.

**Definition of done:**

- every acceptance criterion is met and the verify command passes;
- tests come with the change;
- a change to a screen shows screenshots, light and dark and at the largest text size, next to its
  mockup if it has one;
- every finding of the PR review is fixed or answered on the PR;
- `ARCHITECTURE.md` is updated if the change alters how the system works;
- a Proposed ADR in the PR is accepted or removed;
- nothing outside the task's scope.

By default the maintainer squash-merges one commit per issue on `main`, titled with the PR title. GitHub
deletes the branch and the issue closes.
On the board, the card moves to Done.

**A PR from outside** (a fork) takes a different path, because the repository is public:

- GitHub holds back the workflows of an outside contributor's PR until the maintainer approves the
  run (a later push may need approving again). CI then runs as for any PR, with read-only
  permissions, and must be green.
- The configured review does not run on the PR itself: `claude-review.yml` skips PRs from forks, so
  that its token is never exposed to code from outside. To have it reviewed, the maintainer pushes
  its commits to a branch of this repository and opens a PR from that branch, which is reviewed as
  any other. The findings go back to the contributor, who pushes the fixes to the original PR.
- That step gives the contributor's code what the skip withholds. A PR from a branch of this
  repository runs the workflow files of its own head with the repository's secrets, CI runs the
  contributor's code (install scripts, tests, configs), and the review reads the contributor's text
  as input. So the maintainer first reads the whole diff, and does not push a PR that changes
  `.github/`, `.agent-workflow/`, `.claude/`, a `package.json` or `pnpm-workspace.yaml`, `scripts/`,
  `AGENTS.md`, `CLAUDE.md` or `docs/REVIEW.md`. Such a PR gets no automated review; the maintainer
  reviews it alone.
- Everything else is as above: one issue per PR, the same definition of done, and only the
  maintainer merges.

### 7. Wrap up the feature

The wrap-up task marks the design Implemented (frozen from then on), reconciles `ARCHITECTURE.md`,
and marks the PRD Shipped. The feature issue closes when all its sub-issues are closed. Lessons
feed back: the same agent mistake twice becomes a rule in `AGENTS.md`, and an assumption that
proved wrong becomes a superseding ADR. A mistake about how a screen looks becomes a rule in
`DESIGN.md` instead.

Before closing, post a short retrospective on the feature issue using only linked issues,
PRs, reviews and checks. Count each attempt once across issue and PR records by run, issue,
role and attempt. Include abandoned work. Compare similar tasks by model, harness and effort.
Report elapsed feature time, waiting, maintainer interventions, retries, fixes or reverts
and known cost. Flag missing data. For every partial or weak result, even a success, name
what would strengthen the proof or why judgment remains. Test a proposed check against a
past failure before relying on it.

**Example.** Two similar export changes in one run. Both workers used medium effort.
Times are minutes from the first start. Review counts as work. Only waiting for maintainer
approval is idle here. Each PR links to its issue.

| GitHub record | Worker attempt | Minutes | Cost | Evidence |
|---|---|---|---|---|
| Issue 1 | 1, model A on X | 0–4 | null | Interrupted before PR |
| PR 3 for issue 1 | 2, model B on Y | 4–10 | $0.06 | Links attempt 1. Partial. Header test passed, review caught broken quoting on a comma. |
| PR 3 review fix | 3, model B on Y | 10–13 | $0.03 | Reviewer confirmed corrected sample. No quoting test. Merged at 13. |
| PR 4 for issue 2 | 1, model A on X | 13–20 | $0.05 | Weak. Maintainer approved the column order from a preview after a wait from 20 to merge at 25. |

Two merges in 25 minutes, five waiting, one intervention, one retry and one review fix.
Four attempts cost $0.14 plus one unknown. A/X had one interruption and one success,
B/Y a retry and its fix. Too little evidence to change routing. For PR 3, round-trip a
field containing a comma and show the test fails before the fix. For PR 4, column order
still needs product judgment until the maintainer specifies a stable order.

### 8. Close the phase

When the exit criteria in `ROADMAP.md` are met, the maintainer confirms, the milestone closes, and
`ROADMAP.md` marks the phase Done. Then the next phase is shaped.

## Special cases

| Situation | What happens |
|---|---|
| Bug | Bug form. Triage adds area and milestone; once reproducible, it rewrites the body in the task form's sections, keeping the report under Context, then records the assessment and adds `agent-ready`; from then on it is a task |
| Unknown or risky area | A spike: time-boxed, ends in a design section or an ADR |
| Small change (typo, version bump, one-file fix) | An issue and a PR; no design |
| A task needs a screen or pattern its design did not mock | It stops and asks, as for any gap: a mockup round with the maintainer, recorded on the issue, the mockup committed with the task |
| The look itself changes (colours, type, shapes) | Mockup rounds with the maintainer, then a revision of design 0003 or a design that supersedes it, and DESIGN.md updated in the same PR |
| A decision has to change | A new ADR supersedes the old one. An affected design is revised while Draft or Accepted, or superseded by a new one once Implemented |
| Scope changes mid-phase | `ROADMAP.md` changes in a PR the maintainer merges; issues are re-milestoned |
| An agent is stuck, or the task is wrong | The PR stays a draft; the agent explains on the issue and adds `decision`; the task is re-sliced. No workarounds |

## Running agents in parallel

- Each agent works in its own working copy: a git worktree beside the main checkout for a local
  agent, its own clone for a cloud agent. Never two agents in one folder.
- At most two or three local agents at once: each has its own `node_modules`, and any that run
  the app run their own Metro or Electron and, for a device build, Gradle or Xcode.
- Tasks that run together must not both restructure a hotspot file (see Slice).
- Branches catch up by merging `main` in, never by rebasing; squash merges keep `main` clean.
- GitHub enforces three rules on `main`, through a ruleset: it changes only through a PR whose CI
  is green, it cannot be force-pushed, and it cannot be deleted. The ruleset covers `main` only
  and is silent on who merges, so the rest is still written down: `AGENTS.md` states the rules
  (one working copy and one branch per agent, never another task's branch, maintainer
  merges by default).

Check the selected harness and host before assigning work. Claude's optional denies match
command text and can miss combined flags or implicit pushes. Assume no local guards for
other harnesses. Require host enforcement for missing protections as AGENTS.md describes.

## The board

The [Xolo project](https://github.com/users/AzaelCC/projects/4) is moved by automation only:

| Event | Status |
|---|---|
| Issue added to the repo | Todo (auto-added to the project) |
| A pull request is linked to it | In Progress |
| Issue closed or PR merged | Done |

Views: **Now** (the current milestone as a board) and **Roadmap** (a table grouped by milestone,
where each feature issue shows its sub-issue progress).

## Where to look

| You want to know | Look at |
|---|---|
| Where are we overall? | The progress skill, or the milestone's progress |
| What is being worked on? | Open PRs: a draft is a task in progress |
| Both, on one page | The board's Roadmap and Now views |
| What needs the maintainer? | PRs ready for review, issues labelled `decision` |
| What got done? | The milestone's closed issues |
| Why is X built like this? | Its design doc, then the ADRs it links |

The progress skill reports the current phase and its progress, work in
flight, what is waiting on the maintainer, and what can start next. The planner skill starts a planning
session: it adds the dependency waves and critical path, finds
what needs fixing on the tracker, and slices accepted designs into assessed tasks. It changes
GitHub only in one batch the maintainer confirms.
