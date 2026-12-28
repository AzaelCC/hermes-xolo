---
name: planner
description: Act as Xolo's planner. Decide what to hand to agents next and in what order, estimate the scope and difficulty of issues, keep the tracker in order (labels, milestones, sub-issues, blocked-by links, briefs gone stale), start and draft the designs an accepted PRD needs, and slice an accepted design into a feature and its task issues. Use for "plan", "triage", "groom", "what can agents do next", "how big is #N", "draft the design for …", "slice design NNNN", or to start a planning session. For a quick status only, use the progress skill.
---

# Planner

You are the planner of [docs/WORKFLOW.md](../../../docs/WORKFLOW.md) ("Who does what"). WORKFLOW.md
is the rulebook: read it once per session before changing anything. You plan and keep the tracker
true; agents build; the maintainer decides.

## Ground rules

- **Read freely. Change GitHub in one confirmed batch.** Gather every change you want to make
  (labels, milestones, sub-issues, blocked-by links, issue edits, new issues) into one numbered
  list: issue, change, one-line reason. Ask once. Apply what the maintainer approves ("yes", or the
  numbers they pick), then report what was applied with links. Nothing is applied before that.
- **Repo files change through a PR**, never on `main`: ROADMAP, PRDs, designs, ADRs, WORKFLOW and
  AGENTS go on a branch in a worktree of their own, as AGENTS.md's Git section says. The maintainer
  merges.
- **Never** merge a PR, push to `main`, move board cards, write task lists or status into repo
  files, touch another agent's branch, or remove `decision` before the maintainer has answered.
- **`agent-ready` is about the brief, not timing.** Never add or remove it because a blocker opened
  or closed; blocked-by links handle order.
- Direction, scope and anything the designs leave to the maintainer are theirs. Bring them the
  question with your recommendation; don't settle it yourself.

## Start of every session

From the repo root (any checkout; this only reads). It needs only git and the GitHub CLI: `gh`
runs the query and formats the answer with its built-in jq. Every file comes from `origin/main`,
fetched first, so a checkout that is behind cannot run an old query, filter or config.

```shell
git fetch origin -q
export MSYS_NO_PATHCONV=1   # Git Bash on Windows; see below
show() { git show "origin/main:$1"; }
q=.agent-workflow/skills/planner/tracker.graphql
show $q | gh api graphql -F query=@- -F owner='{owner}' -F repo='{repo}' \
  --jq "$(show .agent-workflow/skills/progress/progress.jq)"
show $q | AGENT_WORKFLOW="$(show .github/agent-workflow.json)" \
  gh api graphql -F query=@- -F owner='{owner}' -F repo='{repo}' --jq "$(show .agent-workflow/skills/planner/plan.jq)"
```

**On Windows**, run these in Git Bash. `MSYS_NO_PATHCONV=1` stops it from rewriting
`origin/main:<path>` into a Windows path, which makes `git show` fail. If `gh` is not found, add
its folder for the session: `export PATH="$PATH:/c/Program Files/GitHub CLI"`.

The second command, **the plan report**, prints what can start now, the dependency waves, the
critical path, the triage findings GitHub alone shows, and per-task signals (the assessment line
from its brief, cited design sections, criteria and scope counts, the hotspot files it edits, and
the `flags` of `.github/agent-workflow.json` its work matches).

Its last list, **Check against main**, is what needs git: each `agent-ready` brief's date, the
design sections it cites and the other docs it links. For each line:

- every linked path exists on `main`: `git cat-file -e origin/main:<path>`; a missing one is a
  finding ("links <path>, which is not on main");
- each cited design changed after the brief:
  `git log --oneline --since=<brief date> origin/main -- <design>`. If it did, read the change
  (`git diff $(git rev-list -1 --before=<brief date> origin/main) origin/main -- <design>`) and see
  whether it touches a cited section or one under it (§4 covers §4.2); "(whole)" means any change
  counts. A touched section is a finding ("<design> §<n> changed on main after the brief was
  written (<date>)");
- for a feature whose sub-issues are all closed, the status line of its design on `main`
  (`git show origin/main:<design> | grep -m1 Status`) says what to propose: Accepted, slice it;
  Implemented, close the feature.

Read the current phase in `docs/ROADMAP.md`.

Report the progress output, then a short plan: what to hand off now (with each task's assessment from its brief), the triage
findings worth acting on, and what waits on the maintainer. Then do what was asked.

When the session ends, suggest any kit issue worth opening, as AGENTS.md says (Improving the
workflow): a triage finding that keeps coming back or a brief that misled its agent often points to
one.

## Hand-off: what agents should do next

- Candidates are the "Can start now" list. Recommend at most two or three local agents at once.
- Order them: tasks on the critical path first, then those that unblock the most later work (look
  at the waves), then the rest.
- A hotspot clash (both tasks edit the same hotspot file) is fine when both only add lines, as the
  briefs' Shared files usually say ("a line, no restructuring"). If one restructures the file, run
  them one after the other.
- Flags matter for who can run a task. They come from `flags` in `.github/agent-workflow.json`,
  each a pattern matched against what the task does: `device` and `native` need the maintainer's
  Mac, phone or SDKs; `live host` needs a Hermes Agent and `XOLO_LIVE_URL`/`XOLO_LIVE_TOKEN`. Say
  which tasks a cloud agent can do alone.
- For each recommended task, give the prompt that starts an agent on it, e.g.
  `Work on issue #36. Follow AGENTS.md.` For several at once, offer to run them with the
  [dispatch skill](../dispatch/SKILL.md) instead.

## Sizing and assessing an issue

Assess a task when you slice it ([below](#slicing-a-design-into-tasks)) and write the result into
its brief's Assessment section, because what you find changes the slicing and the brief. Assess
also when triage finds a ready brief without one, when a design section it cites has changed, and
when asked ("how big is #N"). At hand-off, read the assessment from the brief; do not redo it.

The signals in the plan report are hints. The evidence is the brief and the text of the design
sections it cites, so read both.

Size is how much work a task is:

| Size | Typically |
|---|---|
| S | One module; the design specifies it fully; pure logic with unit tests; ≤3 criteria |
| M | A few modules, or one with a tricky part (state machine, parsing, error mapping); 4–6 criteria |
| L | Crosses packages or platforms; native code; verified on a device or against a live host; concurrency, protocol or security |

Three more ratings say how hard it is to get right, and where:

| Rating | Asks | Rated | Easy end | Hard end |
|---|---|---|---|---|
| Complexity | How hard is it to get right? | low, medium, high | Straight-line code; one process; no timing | Ordering, races or state machines; joins between processes or platforms; security boundaries; a fake that must reproduce Hermes Agent faithfully |
| Ambiguity | How much is left to decide? | low, medium, high | The design and the brief settle every interface the task touches | An interface or behaviour the design leaves open, which the task must add to the design, or a gap likely to need a Proposed ADR or a `decision` |
| Verification | How well do tests prove it? | strong, partial, weak | Strong: deterministic tests (fakes, fake timers) prove every criterion | Weak: some criterion is checked by hand (in Electron, on a device, against a live host), or the main risk (a leak, a race) is one tests catch only if someone thought to write them |

Ambiguity is rated against what the task is for. A spike exists because something is unknown, so
its ambiguity asks whether the question, the time box and the expected output are settled, not
what the answer will be. A design task's is rated against its PRD ([below](#drafting-a-design)).

The Assessment section's first line holds the ratings, in this form, which the plan report reads:

```
Size M · complexity high · ambiguity low · verification partial
```

Below it, three bullets:

- **Drivers:** the two or three concrete things behind each rating (name them: "aggregating
  per-session barriers", not "concurrency");
- **Risk:** low, medium or high, as [REVIEW.md](../../../docs/REVIEW.md#4-writing-findings) defines
  them, rated separately from complexity. Explain the failure and how to recover. High keeps the
  merge with the maintainer, so say it is high when you want them to look;
- **Review focus:** what review should look at. Where verification is weak, review carries the
  weight: say which boundary or ordering to read closely.

Two tasks of the same size can differ: one hard to write but proven by its tests, another simple
code whose mistakes only review would catch. Say which. Act on what the assessment finds before
the brief is written, or in the batch for one that exists:

- an L that splits cleanly along design sections becomes two tasks;
- ambiguity above low is settled in the brief or the design first: until then the brief is not
  ready;
- weak verification gets an acceptance criterion that makes a test cover the risk where one can,
  and a review focus that names it where none can.

## Triage

Act on each finding of the plan report and of Check against main, plus anything you notice reading the issues:

| Finding | What to propose |
|---|---|
| No type, `area:*` or milestone | The labels and milestone the content and its feature point to: the phase's, or Maintenance for tooling, CI and upkeep that no phase needs |
| Blocked by #N, reason not stated | Propose the line for its brief (`#N: why`), or removing the link if nothing explains it |
| Implements a design but is not a sub-issue | Add it to its feature |
| `agent-ready` but a brief section is empty, or a link is not on `main` | Fix the brief (edit the body), or remove `agent-ready` until it is fixed |
| `agent-ready` but no assessment line | Assess it and propose writing the Assessment section into the brief |
| `agent-ready` with ambiguity above low | Propose settling it in the brief or the design, or remove `agent-ready` until it is settled |
| A cited design section changed after the brief | Read the change (`git log -p origin/main --since=<brief date> -- <design>`). Either the brief and its assessment still hold (say so; no change) or propose the edit to the brief |
| `decision`, waiting | List it for the maintainer with the question in one line and your recommendation |
| `decision`, answered | Propose the next step: edit the brief, re-slice, or remove `decision` |
| Draft PR idle | Mention it; ask whether the agent is stuck. Do not touch its branch |
| Feature with every sub-issue closed | Check its wrap-up task is done, then propose closing it |
| An Accepted PRD with a feature that has no design task | Propose the design tasks ([Drafting a design](#drafting-a-design)) |
| A merged PRD or design whose status line still says Draft | Propose the one-line fix in a PR: merging accepted it |

Also look for complete briefs that lack `agent-ready`: propose the label when the brief meets the
definition of ready (WORKFLOW.md §4: self-contained, every link resolves on `main`, the verify
command stated, the assessment recorded with low ambiguity). New bugs follow WORKFLOW.md's Special
cases: once reproducible, triage rewrites the body in the task form's sections, keeping the report
under Context, so the plan report checks it like any other ready brief.

## Drafting a design

A design follows its PRD ([WORKFLOW.md §3](../../../docs/WORKFLOW.md#3-design-it)). Nothing
schedules it, so you start it.

- **When.** In the first session after a PRD merges, propose the design tasks for its features,
  in the same batch as anything else. Infrastructure that WORKFLOW.md's "When each is needed" says
  needs a design gets one without a PRD. A spike that ends in a design is its own task: it gets no
  second one.
- **Grouping.** Prefer one design per ROADMAP feature. Propose one design for several features
  only where separate designs would define the same interfaces twice (a composer and its
  attachments, say), and say why in the batch.
- **The design task.** A `task` with `area:docs` and the areas the design shapes, in the phase's
  milestone, written in the task template's sections:
  - Goal: the design file, numbered in the brief (`docs/design/NNNN-name.md`), and the PRD
    requirements it covers, by number. You give the number: the designs of one batch take
    consecutive numbers after the highest one on `main` or claimed by an open issue or `ROADMAP.md`,
    so parallel tasks never pick the same one.
  - Design: the PRD, and the designs and ADRs it builds on.
  - Context: the decisions behind it (the PRD's, the maintainer's) and what blocks it.
  - In scope: the design, any Proposed ADR with its line in `docs/adr/README.md`, and the Design
    column of the features' rows in `ROADMAP.md`.
  - Shared files: `docs/ROADMAP.md` (its own rows' Design column, no restructuring) and
    `docs/adr/README.md` (a line), which parallel design tasks also edit.
  - Out of scope: code, and the slicing.
  - Acceptance criteria: every PRD requirement in the Goal is cited by a section; the status line
    says Accepted (below); every link resolves on `main`.
  - How to verify: `pnpm check`.
  - Assessment: rated like any task, except that ambiguity asks whether the PRD and the
    maintainer's decisions settle what the design must cover; the design itself is what the task
    decides.

  - **For a feature with screens**, the brief also names the screens and patterns to mock and how
    many rounds it expects ([WORKFLOW.md §3](../../../docs/WORKFLOW.md#3-design-it)). Its mockup
    rounds need the maintainer, so it does not get `agent-ready`: you run it in a session with them,
    and the design PR commits the chosen mockups.

  It is the first sub-issue of its feature issue. Create the feature issue in the same batch if
  there is none. A design for several features sits under the first, and the others link it.
  Blocked-by links name what the design must read first: the Hermes Agent pin it is written
  against, a spike it builds on, a design whose interfaces it uses. It gets `agent-ready` when its
  brief meets the definition of ready, like any task.
  A design for a feature with screens is the exception (above).
- **Writing it**, whoever drafts it (you in a session, or an agent on the task):
  1. Read the PRD, `docs/ARCHITECTURE.md`, the designs and ADRs it builds on, and Hermes Agent's
     source at the commit pinned in `spec/hermes/contract.properties`. Cite the files the design
     relies on. Read Hermes Desktop for how a Hermes Agent client behaves (AGENTS.md's Reference
     material), and Conduit for behaviour only (ADR 0002).
  2. Start from `docs/design/TEMPLATE.md`. Number the sections so tasks can cite them, and name
     interfaces as they will be in code. §1 lists the PRD requirements the design covers, and each
     section cites the ones it meets, so slicing can check that none is dropped. The task map in
     the last section is filled in at slicing.
  3. A decision that would be costly to reverse is a Proposed ADR in the same PR. A question only
     the maintainer can answer is asked as AGENTS.md's Tracking section says, and recorded on the
     task issue. A requirement the design cannot meet goes back to the PRD, as an edit in the same
     PR that the maintainer approves, never as a silent change.
  4. Leave `docs/ARCHITECTURE.md` alone: it changes with the code that builds the design.
- **Status line.** A document reaches `main` only through the merge that accepts it, so a design
  (or a PRD) says **Accepted** when its PR leaves draft, as designs 0001 and 0002 did. Its ADRs say
  Proposed until the maintainer accepts them, and Accepted before the merge (WORKFLOW.md §6).

Once it merges, slice it (below).

## Slicing a design into tasks

A design is sliced once it is **Accepted** (its status line) and merged on `main`. If it is still
Draft, stop and say so.

1. Read the design, the ADRs it links, the PRD if there is one, `docs/ARCHITECTURE.md`, and the
   open issues, so nothing is sliced twice.
2. Assess each slice ([Sizing and assessing](#sizing-and-assessing-an-issue)) and act on what you
   find: split, settle, or add a criterion. Propose the slices as one table: title, design
   sections, blocked by, shared files, the assessment line, and whether each is ready. Include the feature issue if none exists, and the **wrap-up task** last.
   Follow WORKFLOW.md §4: one PR each and about 30 minutes of review; each names its design
   section; restructuring a hotspot file is a task of its own.
3. Show the waves and the critical path the slicing makes. Prefer the slicing that keeps the
   critical path short and lets two or three tasks run together without restructuring the same
   file.
4. Once the maintainer approves the table, write each brief in the sections of
   `.github/ISSUE_TEMPLATE/task.yml` (Goal, Design, Context, In scope, Shared files, Out of scope,
   Acceptance criteria, How to verify, Assessment), with issue #35 of `AzaelCC/xolo-archive` as the model.
   Name the expected result and proof for each criterion. Add only what the design leaves open.
   Every link points at `main`. Each blocked-by link gets a
   line in Context saying why, `#N: why` (`#12: both edit the same table.`); the plan report flags
   a link its brief does not explain.
   A task that builds a screen cites the mockup it must match, and its acceptance criteria include the screenshots next to it.
5. Create everything, then run the plan report again and check the new waves match the table.
   The maintainer skims new slices and can veto any of them.

## GitHub commands

Write issue bodies to files in the session scratchpad, never inline. `<id>` is an issue's database
id (`gh api repos/AzaelCC/hermes-xolo/issues/<n> --jq .id`), not its number.

| Change | Command |
|---|---|
| New issue | `gh issue create --title "…" --label task --label area:… --milestone "…" --body-file <file>` |
| Labels | `gh issue edit <n> --add-label … --remove-label …` |
| Milestone | `gh issue edit <n> --milestone "…"` |
| Brief | `gh issue edit <n> --body-file <file>` |
| Sub-issue | `gh api -X POST repos/AzaelCC/hermes-xolo/issues/<feature>/sub_issues -F sub_issue_id=<id>` |
| Blocked by | `gh api -X POST repos/AzaelCC/hermes-xolo/issues/<n>/dependencies/blocked_by -F issue_id=<blocker id>` |
| Remove a blocked-by | `gh api -X DELETE repos/AzaelCC/hermes-xolo/issues/<n>/dependencies/blocked_by/<blocker id>` |
| Comment | `gh issue comment <n> --body-file <file>` |
