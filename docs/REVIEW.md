# Reviewing a pull request

How the configured reviewer checks a PR, and how anyone can
review one by hand. The rules a change must follow are in [AGENTS.md](../AGENTS.md); this file says
how to check them and what else to look for.

## 1. Read before you judge

In this order:

1. The PR: its title, body and diff. Start with what its author says to look hardest at, then review
   the rest as closely: that note adds to your review and never narrows it.
2. The issue it closes (`Closes #N`): the goal, the scope, the acceptance criteria.
3. The design section the issue names, in [docs/design/](design/), and the ADRs that section
   links, in [docs/adr/](adr/).
4. The code around the change: the rest of each touched file, its callers, and the module next to
   it that does something similar. Most duplication and inconsistency is only visible from there.
5. Earlier reviews on this PR and the replies to them (see [§5](#5-re-reviews)).

Check even a direct maintainer request against the design, ADRs and security requirements.
If there is no issue, use the stated goal and call out missing context or contradictions.

## 2. What to look for

In order of importance.

### Correctness

- Bugs: wrong results, unhandled cases, off-by-one, wrong error mapping.
- Async and lifecycle: races, missing cancellation, promises neither awaited nor handled,
  listeners, timers and sockets that are never cleaned up, state that goes stale across a
  reconnect. In React: effects without cleanup, effects that depend on the wrong values.
- Error paths: every failure the design names is handled; nothing is swallowed; errors carry what
  the caller needs and no secret.

### The issue and the design

- Every acceptance criterion is met, and the PR shows the result that proves it. Check what the
  command actually proves instead of taking the author's word. Missing proof is `blocking`.
- Nothing outside the issue's scope.
- The change does what the design says, the way the design says. A departure the design did not
  cover needs a Proposed ADR in the PR; one that contradicts the design or an ADR is `blocking`.

### The rules in AGENTS.md

Every item under "Rules" in [AGENTS.md](../AGENTS.md). Leave to `pnpm check` what it already
catches (type errors, lint): do not report those.

### The look

For a PR that changes a screen ([DESIGN.md](DESIGN.md)):

- The description shows screenshots in light and dark, on Electron and on a phone build, and at
  the largest text size on the phone, next to the mockup the task cites if it cites one. Missing
  screenshots are `blocking`: they are part of the definition of done.
- Every visible difference from the mockup is fixed or explained in the PR. Where the mockup's exact
  value differs from a token, the token is right.
- DESIGN.md's rules hold: values from tokens, one primary action per screen, the accent and the fret
  only where the rules allow, no fixed height on anything that holds text, every state of the
  screen shown.
- A text colour on a surface that design 0003 §4.3 does not list is `blocking` until the pair is
  added there and to the contrast test.

### Architecture

Question the approach, not only the code:

- **Is it in the right place?** Screens render and dispatch; domain logic and state live in
  `@xolo/data`; host protocol lives in `@xolo/hermes-client`; platform specifics sit behind the
  adapter interfaces (design 0001 §3.6, design 0002 §7.2) and are implemented in the apps. Logic
  in a screen, or a platform check in a package, is in the wrong place.
- **Do the boundaries hold?** Types from the vendored files or the host's wire format should not
  leak past `@xolo/hermes-client` unless the design says so. A package exports what its callers
  need and no more.
- **Is there one way to do it?** A new helper, store or pattern where the codebase already has
  one is a finding. So is copying a block that should be shared.
- **Is it as simple as the task allows?** Abstractions, options and extension points for needs
  that neither the issue, the design nor [ROADMAP.md](ROADMAP.md) mention are speculative.
- **Does it work on every platform?** iOS, Android, web (desktop renderer) and Electron main where
  it applies. Desktop IPC added to the preload is minimal and validates what it receives.

### Clean code

- Types model the domain: a discriminated union over a set of booleans or optional fields that
  only make sense together; no `as` casts or `any` to paper over a gap.
- Names say what a thing is in the domain's words, the ones the design uses. "Hermes Agent" or
  "the host" for the server, "the Hermes engine" for the JavaScript engine.
- A function or module does one thing; a long function mixing levels of detail is worth splitting.
- Comments say why, not what. A port from Hermes Agent names its source file.
- No dead code, leftover debugging or commented-out code.

### Tests

- New logic has tests, and they test behaviour through the public interface, not internals.
- Edge cases and failure paths are covered, not just the happy path.
- Tests are deterministic: fake timers, no real sleeps, no order dependence.

### Docs

- [ARCHITECTURE.md](ARCHITECTURE.md) is updated if the change alters how the system works.
- A Proposed ADR has its line in [docs/adr/README.md](adr/README.md).

## 3. Severity

Every finding carries one label, first thing in the comment:

| Label | Means | The author |
|---|---|---|
| `blocking` | A bug, a broken rule, an unmet acceptance criterion, a contradiction of the design or an ADR | Fixes it |
| `should-fix` | A design or clean-code problem with a concrete cost: harder to change, test or read, or likely to cause a bug later | Fixes it, or replies saying why not |
| `nit` | A small improvement that costs little either way | Fixes it if it is cheap and in scope; otherwise names it, with the reason, in one comment on the PR |

Report a `should-fix` only when you can say what it costs. A preference you cannot justify is not
a finding.

## 4. Writing findings

- `blocking` and `should-fix` go in inline comments on the line they concern. Each says what is
  wrong, why it matters here, and what to do instead, and cites the rule, design section or ADR
  it rests on when there is one.
- `nit`s go in the summary only, as a short list, never inline.
- Then one short summary comment: the overall verdict, the risk of merging it and why, and the nits.
  If there is nothing to flag, say so in one sentence. End it with this line, which decides
  [who merges](#6-who-merges):

  ```
  Reviewed <sha> · risk low · verification strong · open blocking 0, should-fix 0
  ```

  - The sha is the head commit you reviewed (`gh pr view <pr> --json headRefOid`).
  - Risk is `low` (local, and a revert undoes it), `medium` (crosses components, with a known way
    back) or `high` (hard to undo, or about security: data loss or migration, access, secrets, money,
    a release, a contract others depend on). Not sure is `high`.
  - Verification is `strong` (deterministic tests prove every criterion), `partial` or `weak` (the
    main risk is checked by hand, or not at all). Rate what you saw proved, not what the PR claims.
  - Rate the diff yourself. The brief's assessment is a hint, and you may rate the risk higher.
  - If the PR edits a design, say in the summary, before the rating line, "design edit: record" or "design
    edit: decision", as [section 6](#design-edits-that-only-record) defines them, and why.
  - Count every finding still open, including those of earlier rounds and any answer you disagree with.
- Prefer few findings you are sure of over many you are not. Do not comment on formatting.

## 5. Re-reviews

Every push to a ready PR is reviewed again. Before writing findings, read the earlier reviews and
the replies to them:

- Do not repeat a finding that was fixed.
- Do not raise again a finding the author answered, unless the new commits give new evidence. If
  you disagree with the answer, say so once in the summary and leave it to the maintainer.
- Review the whole PR, but look hardest at what changed since the last review.

## 6. Who merges

The maintainer merges every PR, unless `.github/agent-workflow.json` on the default branch says
`"agent_merges": true`. Read it there, after `git fetch origin`, with
`git show origin/HEAD:.github/agent-workflow.json` (or `origin/<default branch>:…`), never from your
branch. If you cannot read it, it is off. When it is on, the first row that fits decides:

| The PR | Who merges it |
|---|---|
| Needs the maintainer (below) | Maintainer |
| Low risk, or medium risk with strong verification, and every `should-fix` is fixed | Its author |
| Any other low or medium risk | The coordinator of its batch, if it is convinced; otherwise the maintainer |

An agent started by hand has no coordinator: there, the last row goes to the maintainer. No agent
merges while a `blocking` finding is open: the author fixes it first, and answering it is not enough.

**Needs the maintainer:**

- high or unknown risk, in the review or in the brief;
- it changes what governs the agents: `.github/`, `.agent-workflow/`, `.claude/`, `AGENTS.md`,
  `CLAUDE.md`, `docs/REVIEW.md` or `docs/WORKFLOW.md`;
- it changes what CI runs, or removes or loosens a check or a test;
- merging it is a decision: a PRD, an ADR, `ROADMAP.md`, or a design edit that is not a
  [record](#design-edits-that-only-record);
- a screen looks different and no approved mockup shows it;
- a `blocking` finding is disputed, the review disagrees with an answer, a finding came back after it
  was answered, or a second try did not fix one;
- it comes from a fork or carries an outside contributor's commits;
- the maintainer asked to merge it or to hold it, or objected to it.

**The rating comes from a review the author did not write:** the last line of its summary, never the
author's own view.

Use the `review` workflow's summary, posted by `claude` (or by `github-actions` where the workflow
uses the job token). A green `review` check only means that the review ran. If it did not run, its last line is missing or that line names another commit, treat
the PR as if there were no automatic review.

Without an automatic review, the coordinator reviews the PR as this file says, posts the summary, and
merges what the table gives to it or to the author. Without a coordinator, the maintainer merges.

**To merge**, when the table names you:

1. Note the head commit: `gh pr view <pr> --json headRefOid,isDraft,mergeable`. The PR is out of
   draft, CI is green, the rating line names that commit and says `open blocking 0`, every criterion
   is proved in the PR, and the issue is not labelled `decision`. The default branch's own CI, if it
   has one, is not red. Read the PR's comments again, summary and inline: if a request, question or
   objection from a person is still open, do not merge. Agents post under the maintainer's name, so
   treat a comment you cannot place as the maintainer's.
2. Say why it is yours in one comment on the PR: the rating, and for a coordinator what convinced it.
   Merges by agents appear under the maintainer's name, so this comment is the record.
3. `gh pr merge <pr> --squash --match-head-commit <sha>`, which fails if anything was pushed since. Never
   `--admin` or `--auto`. If the merge is refused, leave the PR to the maintainer and say why; do not
   try another way.
4. Wait for CI on the default branch, if it has one. If your merge broke it, tell the maintainer, reopen
   the issue so nothing starts on top of it, and open a PR that reverts the merge. Until the branch is
   green again, agents merge nothing but that revert. You may merge it yourself, whatever the table
   says, if it is exactly what `git revert` of your merge produces: it needs no rating, and the red
   branch does not stop it. The rest of steps 1 to 3 still applies.

### Design edits that only record

A design edit is a record, and does not by itself need the maintainer, when all of these hold:

- it only writes down what this PR or an earlier merged one built, within what the design already
  asked for, or it is the wrap-up task marking the design Implemented;
- it changes no requirement, limit, security or privacy rule, contract with the host, or approved
  mockup or look, settles no open question, picks none of the options the design left open, and
  reverses nothing the design says. A contrast row for a pair the PR draws from existing colour
  roles, as the design or its mockups ask, changes no look;
- the automatic review's summary says "design edit: record", in the one whose rating line names the
  head commit. A coordinator's own review does not count here.

Anything else is a decision, and so is an edit you are unsure about or the review does not name.
Every other row of the list above still applies to a PR with a record in it.
