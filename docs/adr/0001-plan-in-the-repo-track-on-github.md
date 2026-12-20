# ADR 0001: We keep plans and decisions in the repo and live status on GitHub

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Xolo is built by one maintainer with Claude as planner and coding agents as builders. Agents start
every task cold: they know only what the brief and the repo tell them. Earlier projects used PRDs
and ADRs in the repo, but tasks were not well defined, so the gap between "what we want" and "what
to do next" was filled by conversation that agents never saw.

We also need to see at a glance where the project is on its roadmap, what is done and what is next,
without maintaining that picture by hand.

## Decision

We keep durable thinking in the repo and live state on GitHub, each in exactly one place:
`docs/ROADMAP.md` for phases, PRDs for what and why, design docs for how, ADRs for single decisions,
`ARCHITECTURE.md` for the current system. Milestones, feature issues with task sub-issues, native
blocked-by links and pull requests hold the status, which the planning reports read from there.
A Project board, moved by GitHub's automation, shows it at a glance. The full process is in
[WORKFLOW.md](../WORKFLOW.md).

*Reworded 2026-12-20 for agent-workflow 0.4.0: the board no longer holds the status, it only
shows it. The decision is otherwise unchanged.*

## Consequences

- Agents can read everything that shapes their task from the repo, at the commit they work on.
- Specs are reviewed as diffs and approved by merging.
- Status is never written into files, so parallel agents do not conflict over checklists.
- Every multi-task feature costs a design doc before work starts. We accept that cost because it is
  what lets several agents build parts that fit together.
- Each feature needs a wrap-up task to freeze its design and reconcile `ARCHITECTURE.md`.

## Alternatives

- **Everything in GitHub** (specs in issues or wiki): no diffs to review, unreadable offline, and
  decisions get buried in threads.
- **Everything in the repo** (a `tasks.md` per feature, as spec-driven tools do): fine for one agent
  working sequentially; with several agents every status change is a conflicting commit, and the
  file drifts from reality.
- **Issues only, no design docs**: each brief restates the design, briefs drift apart, and parallel
  agents invent incompatible interfaces.
