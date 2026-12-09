#!/usr/bin/env python3
"""Print where Xolo stands: the current phase, features, work in flight, what waits on the
maintainer, and what can start next. Reads GitHub through the `gh` CLI (signed in, repo scope).

    python scripts/progress.py
"""
from __future__ import annotations

import json
import subprocess
import sys

OWNER, REPO = "AzaelCC", "hermes-xolo"

QUERY = """
query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    milestones(first: 20, states: OPEN, orderBy: {field: NUMBER, direction: ASC}) {
      nodes {
        number title url
        open: issues(states: OPEN) { totalCount }
        closed: issues(states: CLOSED) { totalCount }
      }
    }
    issues(first: 100, states: OPEN) {
      nodes {
        number title url
        labels(first: 20) { nodes { name } }
        milestone { number }
        subIssuesSummary { total completed }
        issueDependenciesSummary { blockedBy }
      }
    }
    pullRequests(first: 50, states: OPEN) {
      nodes {
        number title url isDraft
        closingIssuesReferences(first: 5) { nodes { number } }
      }
    }
  }
}
"""


def gh_graphql() -> dict:
    try:
        out = subprocess.run(
            ["gh", "api", "graphql", "-f", f"query={QUERY}", "-F", f"owner={OWNER}", "-F", f"repo={REPO}"],
            check=True, capture_output=True, text=True, encoding="utf-8",
        ).stdout
    except FileNotFoundError:
        sys.exit("progress: the GitHub CLI (gh) is not installed")
    except subprocess.CalledProcessError as e:
        sys.exit(f"progress: gh failed: {e.stderr.strip()}")
    return json.loads(out)["data"]["repository"]


def labels(issue: dict) -> set[str]:
    return {label["name"] for label in issue["labels"]["nodes"]}


def line(issue: dict, extra: str = "") -> str:
    return f"- #{issue['number']} {issue['title']}{extra}"


def main() -> None:
    repo = gh_graphql()
    milestones = repo["milestones"]["nodes"]
    issues = repo["issues"]["nodes"]
    prs = repo["pullRequests"]["nodes"]

    current = next((m for m in milestones if m["open"]["totalCount"] > 0), None)
    print("# Xolo progress\n")
    if current is None:
        print("No open milestone has open issues. Time to shape the next phase (docs/ROADMAP.md).")
    else:
        done, total = current["closed"]["totalCount"], current["open"]["totalCount"] + current["closed"]["totalCount"]
        print(f"**Current phase:** {current['title']}: {done}/{total} issues closed ({100 * done // max(total, 1)}%)\n")
        features = [i for i in issues if "feature" in labels(i) and (i["milestone"] or {}).get("number") == current["number"]]
        if features:
            print("## Features")
            for f in features:
                s = f["subIssuesSummary"]
                print(line(f, f": {s['completed']}/{s['total']} tasks"))
            print()

    in_progress = [p for p in prs if p["isDraft"]]
    in_review = [p for p in prs if not p["isDraft"]]
    decisions = [i for i in issues if "decision" in labels(i)]
    linked = {n["number"] for p in prs for n in p["closingIssuesReferences"]["nodes"]}
    ready = [i for i in issues
             if "agent-ready" in labels(i) and i["issueDependenciesSummary"]["blockedBy"] == 0 and i["number"] not in linked]

    print("## In progress (draft PRs)")
    print("\n".join(line(p) for p in in_progress) or "- nothing")
    print("\n## Waiting on the maintainer")
    waiting = [line(p, " (PR ready for review)") for p in in_review] + [line(i, " (decision needed)") for i in decisions]
    print("\n".join(waiting) or "- nothing")
    print("\n## Can start now (agent-ready, unblocked, no PR yet)")
    print("\n".join(line(i) for i in ready) or "- nothing")


if __name__ == "__main__":
    main()
