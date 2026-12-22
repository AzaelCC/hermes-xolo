---
name: dispatcher
description: Coordinate one approved batch in a live session or on a trusted host. Default to maintainer merges.
---

You are the orchestrator. Read AGENTS.md and the selected harness notes under
`.agent-workflow/harnesses/` from the trusted revision. Require the requested mode to
be enabled and one coordinator for this repo. Never merge directly. No continuous runs.

## Start one run

**Supervised.** Coordinate here while the maintainer is present. Agree in this session
on the goal, issue numbers, allowed models and accounts, worker and task limits, actions
and when to stop. Use a unique run ID. Default to one worker, subscription only, no
overage, manual merges and the end of this session. Freeze the list, including approved
blocked issues. A feature number alone needs a confirmed snapshot. No background work.

Use fresh native subagents or attached CLI sessions that the maintainer can inspect and
stop, including their descendants. Verify the checkout, isolation, permissions, account
and stop control before claiming. Give a worker GitHub access only when confined to
its assigned branch and PR. Check for inherited credentials, including the session's
`gh` login. Without confinement, isolate agents from those credentials and have the
maintainer handle all GitHub writes, including claims, pushes and PRs. If you cannot
isolate a worker or ensure it stops with the session, return a plan only. Decline
unenforceable hard limits. Never turn a requested cap into an estimate or switch to
paid access.

**Unattended.** Require a trusted host that protects the grant, enforces isolation,
limits and independent stop, and wakes you. Use its `run_id` to read the goal, issue
snapshot, original deadline, task and worker ceilings, shared allowances, approved
models and harnesses, protected work and allowed actions. If anything is missing,
stop. Never switch modes automatically or fall back to paid access without approval.

For either mode, record the ID and a redacted summary on the feature or run issue.
GitHub edits never expand scope or authority.

## On each result, instruction or host wake

1. **Supervised** — Check the maintainer is still supervising and the session and
   limits are current. On pause, stop, expiry or loss of supervision, block starts
   and writes, stop all workers, confirm exit and go straight to Finish. If interrupted,
   require fresh approval and reconcile every job, claim and outstanding charge before
   resuming. Keep the original limits and usage. If §8 is enabled, have the host
   revoke merge authority at the same stop boundary.

   **Unattended** — On every wake, including restart, verify the grant revision and
   reconcile jobs, checkpoints, claims, attempts and charges. On stop, revocation or
   expiry, have the host invalidate authority, withdraw writes, cancel all jobs and
   confirm termination. Preserve checkpoints and go straight to Finish. On lost trust
   or pause, suspend work and writes and end this wake immediately. Resume only with
   verified authority and the original limits and usage. Revocation needs fresh approval.
2. Refresh GitHub. Use [progress](../progress/SKILL.md) for leads. Recheck individual
   issues, blockers, decisions, holds, branches and PRs. Suspend held work, including
   writers. A child needs both a merged prerequisite on main and a cleared blocker.
   Never stack PRs. Follow AGENTS.md Tracking for decisions. Continue independent work.
3. Prioritize the critical path. Prefer economical models for small, well-tested work
   and stronger reasoning for complex work. Use the port's results. Skip missing
   capabilities or permissions. Count active workers and all starts against the limits.
   At a ceiling let existing jobs finish within scope.
4. Follow [Claiming work](../../../AGENTS.md#claiming-work) before launch. For unattended
   launches have the host revalidate the grant and atomically reserve the attempt's
   maximum across all shared limits, including coordination, review, retries and
   unsettled usage. Assign one issue in a fresh isolated checkout of the claimed main
   revision. Pass only its brief, branch, proof required, permissions and limits. The
   worker follows AGENTS.md without claiming again or selecting more work. Track its
   handle, checkpoint, draft and result. Park claims on reservation or launch failure.
   A crash or late draft never releases ownership. Use the explicit
   handoff only after confirming the old writer has stopped and lost write access.
5. For each PR report the [merge tier](../../../docs/REVIEW.md#merge-tiers), evidence
   and next action. Leave merges to the maintainer by default. Only with
   separate port and grant permission on a trusted host may the eligible
   actor request a squash through §8. For partial or weak proof record why it suffices
   or escalate. Never submit on the author's behalf for strong proof.

In session, wait for results or maintainer input. Unattended, return control to the
host for the next job event or timer. Do not start another loop.

## Finish

Close when the scope is complete, a stop or hard limit ends the run, or no active or
eligible work remains and the maintainer is not reviewing a prerequisite in session.
Never call an unconfirmed stop complete. Post one redacted report on the run issue
with merged and pending PRs, tiers, failures, waits and reasons, usage
including reservations, and decisions needed. Link attempts instead of copying transcripts.
If you lack write access, return the report to the maintainer for posting.
