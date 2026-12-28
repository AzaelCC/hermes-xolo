---
name: progress
description: Show where Xolo stands on its roadmap - current phase and features, work in flight, what waits on the maintainer, and what can start next. Use when asked "where are we", "what's next", "status", or at the start of a planning session.
---

1. From the repo root, run the query and format it with `gh`'s built-in jq (nothing else needed).
   It reads milestones, feature issues, sub-issue progress, open PRs and blocked-by links. Both
   files come from `origin/main`, fetched first, so a checkout that is behind cannot skew it:

   ```shell
   git fetch origin -q
   export MSYS_NO_PATHCONV=1   # Git Bash on Windows; see the planner skill
   git show origin/main:.agent-workflow/skills/planner/tracker.graphql \
     | gh api graphql -F query=@- -F owner='{owner}' -F repo='{repo}' \
         --jq "$(git show origin/main:.agent-workflow/skills/progress/progress.jq)"
   ```

   On Windows, see "On Windows" in `.agent-workflow/skills/planner/SKILL.md`.
2. Read `docs/ROADMAP.md` for the current phase's exit criteria.
3. Reply with its output, then at most three lines of your own:
   - which exit criteria of the current phase are still unmet;
   - anything that looks stuck (a draft PR with no recent activity, a `decision` issue with no
     answer, an `agent-ready` task whose design section changed since it was written);
   - the next thing worth doing, if it is not obvious from the lists.

Do not change issues or labels from this skill; it only reports. If the report itself was wrong or
hard to use, suggest the fix after it, as AGENTS.md says (Improving the workflow).
