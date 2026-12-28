---
name: dispatch
description: Run a batch of Xolo's ready issues with several workers at once, each from branch to reviewed pull request, merge what may be merged without the maintainer, and report the rest. Use for "dispatch #12 and #13", "work through feature #10", "start agents on what's ready".
---

# Dispatch

You coordinate and workers build. Each worker takes one issue from branch to a green, reviewed pull
request, following [AGENTS.md](../../../AGENTS.md) like any other agent. It pushes, opens its PR and
answers its review itself, with the `gh` login this session already has. The maintainer names the
batch. [REVIEW.md](../../../docs/REVIEW.md#6-who-merges) says who merges each PR: the maintainer, or,
where they turned it on, the worker or you.

**Never merge a PR that section does not give to you, and never add an issue the maintainer did not
approve.**

## 1. Settle the batch

1. Read each issue the maintainer named. For a feature, take its open sub-issues.
2. Leave out, and say why, any issue that is closed, is not `agent-ready`, is labelled `decision`,
   or is blocked by an issue outside the batch.
3. An issue that already has a branch (`git ls-remote --heads origin "<issue>-*"`,
   `git branch --list "<issue>-*"`), a worktree (`git worktree list`) or an open PR may be left from
   an interrupted batch. Show what exists and ask whether to continue it. On a yes, once
   the maintainer confirms no one else is on it, its worker continues on that branch and PR.
4. Show the list in one short message: what starts now, what waits for what. If the maintainer
   named the issues, start. If you worked the list out, from a feature for example, wait for a yes.

Run two workers at once unless told otherwise, on this session's model and account. Tasks that
restructure the same hotspot file run one after the other.

Keep a scratchpad, `DISPATCH.md`, at the root of the checkout you run from. When something about the
workflow goes wrong or could go better (a worker failure, a coordination problem, a missed
opportunity, a remark from the maintainer), add a line saying what happened and on which issue, then
carry on: the notes outlast a context compaction, and you judge them at the end (§4). Create it with
the first note, and add to one left by an interrupted batch. It is not a status list. Never
commit it: when you create it, add `/DISPATCH.md` to the file that
`git rev-parse --git-path info/exclude` names, unless it is there already. If the project
tracks a file of that name, use another name throughout.

## 2. Start the workers

Just before each start, check again that the issue is open, unblocked and free, or
yours to continue. Then create its worktree and branch (AGENTS.md, Git), and start a fresh worker there
with the prompt below. To continue an issue, use the worktree its branch already has, and create one
on that branch only if there is none. Never remove or force a worktree to get past an error: it may
hold the only copy of some work. Add to the prompt: "Continue earlier work: first look at the
uncommitted and unpushed changes here."

> Work on issue #N in <worktree>, on branch <branch>. Follow AGENTS.md to the end: draft PR, build,
> verify, mark it ready, act on the review if there is an automatic one. Nobody is in your session:
> ask on the issue as AGENTS.md says, and stop. You have a coordinator: merge the PR only if
> docs/REVIEW.md §6 gives it to its author. Finish by reporting the PR, whether you merged it, how
> each criterion was proved, any trouble with the workflow itself, and anything the maintainer should
> know.

Use this session's own subagents when it has them. If it has none, or the maintainer asks for another
agent, run its CLI from the worktree as a background job of this session:

| Agent | Command |
|---|---|
| Claude Code | `claude -p --permission-mode auto "<prompt>"` |
| Codex | `codex exec --approve-for-me "<prompt>"` |
| OpenCode | `opencode run --auto "<prompt>"` |

Codex's sandbox blocks commits and the network, so add to its prompt: "Request approval to run git, gh
and anything else that needs the network outside the sandbox."

If the first worker cannot commit, push or use `gh`, stop and say so before you start more.

## 3. Follow each one through

- **Check the PR yourself** when a worker finishes: it is out of draft, CI is green, every
  `blocking` finding is fixed and every other one fixed or answered, and the diff stays in scope.
  Send the worker back for what is missing. If a second try does not fix it, leave the PR for the
  maintainer and say what is wrong.
- **Merge what is yours** under REVIEW.md §6. A PR reaches you because its tests or its rating left a
  doubt, so settle it first: read the whole diff against the brief, run the verify command yourself,
  and check the brief's review focus. Merge if you can say why it is safe; if not, send the worker
  back for the missing proof, or leave it to the maintainer with the exact doubt. Merge one PR at a time.
- **Questions** go to the maintainer here, in the session. Record the answer on the issue, remove
  `decision` if the worker added it, and let a worker continue on the same branch.
- **Waiting issues** start once their blocker's PR is merged and GitHub shows them unblocked, from a
  fresh `main`. Never build one PR on another. When only the maintainer's merges are left to
  wait for, say which merge unlocks what.
- **A stopped or crashed worker** leaves its branch and draft PR. Make sure it is no longer running,
  then continue the issue as in §2.
- **If the maintainer says stop**, stop every worker and report where each one was.

## 4. Report

When a PR needs the maintainer, and at the end, give them:

- the PRs that wait for them, in order, each with one line on why it is theirs, its risk and what to
  look at, and the command to paste: `gh pr merge <pr> --squash`;
- what was merged without them, one line each: who merged it, and why that was safe;
- what is unfinished, and what it needs.

Before the final report, read `DISPATCH.md` if there is one. Draft the report, ending with the
kit issues worth suggesting, as AGENTS.md says (Improving the workflow). Delete the file, then send
the report.
