# Formats tracker.graphql's answer as the /progress report. Part of the agent-workflow kit.
def names: [.labels.nodes[].name];
def labelled($label): any(names[]; . == $label);
def line: "- #\(.number) \(.title)";
def list: if length == 0 then "- nothing" else join("\n") end;
.data.repository as $r
| [$r.pullRequests.nodes[].closingIssuesReferences.nodes[].number] as $linked
# The standing "Maintenance" milestone holds work outside the phases: it is never the current phase.
| ([$r.milestones.nodes[] | select(.title != "Maintenance" and .open.totalCount > 0)] | first) as $m
| ([$r.milestones.nodes[] | select(.title == "Maintenance")] | first) as $maintenance
| [
    "# \($r.name) progress", "",
    (if $m == null then "No open milestone has open issues. Time to shape the next phase (docs/ROADMAP.md).", ""
     else
       ($m.closed.totalCount) as $done | ($m.open.totalCount + $done) as $total
       | "**Current phase:** \($m.title): \($done)/\($total) issues closed (\($done * 100 / $total | floor)%)", "",
         ([$r.issues.nodes[] | select(labelled("feature") and .milestone.number == $m.number)
           | "\(line): \(.subIssuesSummary.completed)/\(.subIssuesSummary.total) tasks"]
          | if length > 0 then "## Features", ., "" else empty end | if type == "array" then join("\n") else . end)
     end),
    (if $maintenance and $maintenance.open.totalCount > 0
     then ($maintenance.open.totalCount) as $n
       | "**Maintenance:** \($n) open issue\(if $n == 1 then "" else "s" end) outside the phases", ""
     else empty end),
    "## In progress (draft PRs)",
    ([$r.pullRequests.nodes[] | select(.isDraft) | line] | list), "",
    "## Waiting on the maintainer",
    (([$r.pullRequests.nodes[] | select(.isDraft | not) | line + " (PR ready for review)"]
      + [$r.issues.nodes[] | select(labelled("decision")) | line + " (decision needed)"]) | list), "",
    "## Can start now (agent-ready, unblocked, no PR yet)",
    ([$r.issues.nodes[]
      | select(labelled("agent-ready") and (labelled("feature") | not)
          and ([.blockedBy.nodes[] | select(.state == "OPEN")] | length) == 0
          and (.number as $n | any($linked[]; . == $n) | not))
      | line] | list)
  ]
| join("\n")
