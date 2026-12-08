---
name: progress
description: Show where Xolo stands on its roadmap - current phase and features, work in flight, what waits on the maintainer, and what can start next. Use when asked "where are we", "what's next", "status", or at the start of a planning session.
---

1. Run `python3 scripts/progress.py` from the repo root. It reads milestones, feature issues,
   sub-issue progress, open PRs and blocked-by links through `gh`.
2. Read `docs/ROADMAP.md` for the current phase's exit criteria.
3. Reply with the script's output, then at most three lines of your own:
   - which exit criteria of the current phase are still unmet;
   - anything that looks stuck (a draft PR with no recent activity, a `decision` issue with no
     answer, an `agent-ready` task whose design section changed since it was written);
   - the next thing worth doing, if it is not obvious from the lists.

Do not change issues, labels or the board from this skill; it only reports.
