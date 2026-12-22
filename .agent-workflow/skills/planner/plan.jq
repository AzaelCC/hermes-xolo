# Formats tracker.graphql's answer as the planner's report (SKILL.md, Start of every session): what
# can start now, the dependency waves, the critical path, the triage findings GitHub alone shows,
# and the briefs to check against main with git. Runs inside gh (--jq), so it needs nothing else.
# The project's settings come in through the environment, as the skill runs it:
#   AGENT_WORKFLOW="$(git show origin/main:.github/agent-workflow.json)" \
#     gh api graphql ... --jq "$(git show origin/main:.agent-workflow/skills/planner/plan.jq)"
# Part of the agent-workflow kit (https://github.com/AzaelCC/agent-workflow).

# ---- Settings: hotspots, flags ({name: pattern}) and the maintainer; empty without the file.
def config: $ENV.AGENT_WORKFLOW // "{}" | fromjson;

# ---- Briefs: an issue form's body, split into its `### Heading` sections. Empty fields read as "".
def trim: sub("^\\s+"; "") | sub("\\s+$"; "");
def sections:
  reduce ((.body // "") | split("\n")[]) as $line ({heading: null, s: {}};
    if ($line | test("^###\\s+")) then
      .heading = ($line | sub("^###\\s+"; "") | trim) | .s[.heading] = []
    elif .heading != null then .s[.heading] += [$line]
    else . end)
  | .s | map_values(join("\n") | trim | if . == "_No response_" then "" else . end);
def field($name): sections[$name] // "";

# ---- Labels and dates.
def names: [.labels.nodes[].name];
def labelled($label): any(names[]; . == $label);
def type: (names as $n | ["feature", "task", "bug", "spike"] | map(select(. as $t | any($n[]; . == $t))) | first) // null;
# AGENT_WORKFLOW_NOW (an ISO time) fixes "now", for the kit's tests.
def iso: sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601;
def days: ((($ENV.AGENT_WORKFLOW_NOW // null) | if . then iso else now end) - iso) / 86400 | floor;
def edited: .lastEditedAt // .createdAt;

# ---- The assessment line: `Size M · complexity high · ambiguity low · verification partial`.
def rating($name; $scale):
  (capture("\\b" + $name + "\\s+(?<v>[A-Za-z]+)(\\s|$)") .v | ascii_downcase) as $v
  | if any($scale[]; . == $v) then $v else null end;
def assessment:
  (field("Assessment") | split("\n")[0] // "" | trim) as $line
  | if ($line | test("^Size\\s+[SMLsml](\\s|$)")) then
      {line: $line,
       complexity: ($line | rating("complexity"; ["low", "medium", "high"])),
       ambiguity: ($line | rating("ambiguity"; ["low", "medium", "high"])),
       verification: ($line | rating("verification"; ["strong", "partial", "weak"]))}
      | if .complexity and .ambiguity and .verification then . else null end
    else null end;

# ---- Design citations in the Design field: [{path, sections}]; no sections means the whole design.
def expand($from; $to):
  ($from | split(".")) as $a | ($to | split(".")) as $b
  | if ($a | length) != ($b | length) or $a[:-1] != $b[:-1] then [$from, $to]
    else [range($a[-1] | tonumber; ($b[-1] | tonumber) + 1) | ($a[:-1] + [tostring]) | join(".")] end;
def citations:
  reduce (field("Design") | [scan("(docs/design/[\\w.-]+?\\.md)\\b|§\\s?(\\d+(?:\\.\\d+)*)(?:\\s*[–-]\\s*§?\\s?(\\d+(?:\\.\\d+)*))?")][]) as $m
    ({current: null, cited: []};
      if $m[0] != null then
        .current = $m[0] | if any(.cited[]; .path == $m[0]) then . else .cited += [{path: $m[0], sections: []}] end
      elif .current != null then
        .current as $c | (if $m[2] != null then expand($m[1]; $m[2]) else [$m[1]] end) as $new
        | .cited |= map(if .path == $c then .sections = (.sections + ($new - .sections)) else . end)
      else . end)
  | .cited;

# ---- Docs a brief relies on: the ones it names outside the sections listing what it writes.
def docs: [scan("docs/[\\w./-]+?\\.md\\b")] | unique;
def linked_docs:
  sections as $s
  | if ($s | length) == 0 then (.body // "" | docs)
    else ([$s.Goal // "" | scan("\\bWrite\\s+`?(docs/[\\w./-]+?\\.md)\\b") | .[0]]) as $writes
      | [$s | to_entries[] | select(.key | IN("In scope", "Out of scope", "Shared files") | not) | .value]
      | join("\n") | docs | map(select(. as $p | any($writes[]; . == $p) | not))
    end;

# ---- Signals an assessment starts from; the planner reads the brief and the design, these are hints.
def shared: (field("Shared files")) as $text | [config.hotspots // [] | .[] | select(. as $h | $text | contains($h))];
# A spike's form has Question, How to find out, Time box and Output instead of a task's sections.
def flags:
  (if type == "spike" then [field("Question"), field("How to find out"), field("Output")]
   else [field("Goal"), field("In scope"), field("Acceptance criteria"), field("How to verify")] end
   | join("\n")) as $work
  | [config.flags // {} | to_entries[] | select(.value as $p | $work | test($p; "i")) | .key];
def describe:
  ([assessment.line // "not assessed"]
   + (citations | if length > 0 then [map("design \(.path | capture("/(?<n>\\d{4})-").n // .path)\(.sections | map(" §" + .) | join(""))") | join("; ")] else [] end)
   + (if type == "spike" then []
      else ["\(field("Acceptance criteria") | [scan("(?m)^\\s*- \\[[ xX]\\]")] | length) criteria, \(field("In scope") | [scan("(?m)^\\s*[-*] ")] | length) in scope"] end)
   + (shared | if length > 0 then ["shared: " + join(", ")] else [] end)
   + (flags | if length > 0 then [join(", ")] else [] end))
  | join(" · ");

.data.repository as $r
| $r.pullRequests.nodes as $prs
| ($r.issues.nodes | map(. + {blockers: [.blockedBy.nodes[] | select(.state == "OPEN") | .number]})) as $issues
| ($issues | map(select(labelled("feature") | not))) as $work
| (reduce $issues[] as $i ({}; .[$i.number | tostring] = $i)) as $index
| def pr_for($n): [$prs[] | select(any(.closingIssuesReferences.nodes[]; .number == $n))] | first;
  def state: pr_for(.number) as $pr
    | if $pr then (if $pr.isDraft then "draft PR #\($pr.number)" else "in review, PR #\($pr.number)" end)
      elif (labelled("agent-ready") | not) then "not ready"
      elif (.blockers | length) > 0 then "blocked"
      else "ready" end;
  def title($n): "#\($n) \($index[$n | tostring].title // "")";

  # Waves: each holds every item whose open blockers all sit in earlier waves.
  ([$work[].number]) as $open
| ({placed: [], layers: [], stuck: false,
    pending: ($work | map({n: .number, b: (.blockers | map(select(. as $x | any($open[]; . == $x))))}))}
   | until((.pending | length) == 0 or .stuck;
       .placed as $p
       | ([.pending[] | select(all(.b[]; . as $x | any($p[]; . == $x))) | .n] | sort) as $layer
       | if ($layer | length) == 0 then .stuck = true
         else .placed += $layer | .layers += [$layer] | .pending |= map(select(.n as $x | any($layer[]; . == $x) | not)) end)
  ) as $w
  # Critical path: the longest chain of blocked-by links, built wave by wave, first blocker first.
| (reduce ($w.layers[][]) as $n ({};
      . as $paths
      | ([$index[$n | tostring].blockers | sort[] | select($paths[tostring] != null) | $paths[tostring]]
         | reduce .[] as $p ([]; if ($p | length) > length then $p else . end)) as $best
      | .[$n | tostring] = $best + [$n])
   | [to_entries[].value] | sort_by(.[-1]) | reduce .[] as $p ([]; if ($p | length) > length then $p else . end)
  ) as $path
  # Findings GitHub alone shows. Those that need git are listed under "Check against main".
| ([ $issues[] | . as $i | type as $t
     | (if $t == null then "no type label (feature, task, bug or spike)" else empty end),
       (if ($t | IN("task", "spike", "bug")) and (any(names[]; startswith("area:")) | not) then "no area label" else empty end),
       (if ($t | IN("task", "feature", "spike")) and .milestone == null then "no milestone" else empty end),
       (if .parent.milestone and .milestone and .parent.milestone.title != .milestone.title
        then "milestone \"\(.milestone.title)\" differs from its feature #\(.parent.number) (\"\(.parent.milestone.title)\")" else empty end),
       (if $t == "feature" and .subIssuesSummary.total > 0 and .subIssuesSummary.completed == .subIssuesSummary.total
        then "every sub-issue is closed: if its design is Accepted, slice it; if Implemented, close the feature" else empty end),
       (if labelled("decision") then
          (.comments.nodes[0]) as $c
          | if $c and config.maintainer and $c.author.login == config.maintainer
            then "`decision`: the maintainer answered \($c.createdAt | days) days ago; act on it, then remove the label"
            else "`decision`: waiting for the maintainer for \(($c.createdAt // .updatedAt) | days) days" end
        else empty end),
       (if ($t | IN("task", "bug")) then
          (if $t == "task" and (citations | length) > 0 and .parent == null
           then "implements \(citations | map(.path) | join(", ")) but is not a sub-issue of a feature" else empty end),
          (if labelled("agent-ready") then
             (sections as $s | ["Goal", "Design", "In scope", "Shared files", "Acceptance criteria", "How to verify"]
              | map(select(($s[.] // "") == "")) | if length > 0 then "`agent-ready` but the brief has no \(join(", "))" else empty end),
             (if pr_for($i.number) then empty
              else assessment as $a
                | if $a == null then "`agent-ready` but the brief has no assessment line"
                  elif $a.ambiguity != "low" then "`agent-ready` with \($a.ambiguity) ambiguity"
                  else empty end end)
           else empty end)
        else empty end),
       # Each open blocker is explained in the brief: its number appears there (#3 is not #30).
       (.blockers[] as $b
        | if (.body // "") | test("#\($b)([^0-9]|$)") then empty else "blocked by #\($b), reason not stated" end)
     | {n: $i.number, problem: .} ]
   + [ $prs[]
       | (if (.closingIssuesReferences.nodes | length) == 0 then {n: .number, problem: "PR \"\(.title)\" closes no issue"} else empty end),
         (if .isDraft and (.updatedAt | days) >= 7 then {n: .number, problem: "draft PR idle for \(.updatedAt | days) days"} else empty end) ]
  | sort_by(.n)) as $findings
| [
    "# \($r.name) plan", "",
    "Open issues and PRs from GitHub.",
    (if $r.issues.pageInfo.hasNextPage then "**Only the first 100 open issues were read.**" else empty end),
    "", "## Can start now (agent-ready, unblocked, no PR)",
    ([$work[] | select(state == "ready")]) as $ready
    | ([$ready[] | "- \(title(.number))\n  \(describe)"] | if length > 0 then join("\n") else "- nothing" end),
      ([range(0; $ready | length) as $i | range($i + 1; $ready | length) as $j
        | ($ready[$i] | shared) as $a | ($ready[$j] | shared) as $b | [$a[] | select(. as $x | any($b[]; . == $x))]
        | select(length > 0) | "- Note: #\($ready[$i].number) and #\($ready[$j].number) both edit \(join(", "))"] | join("\n") | select(. != "")),
    "", "## Waves (each wave can run in parallel once the one before it has merged)",
    ($w.layers | to_entries | map("\(.key + 1). \(.value | map("#\(.) (\($index[tostring] | state))") | join(", "))") | join("\n")),
    (if ($w.pending | length) > 0 then "- **Cycle in blocked-by links:** \($w.pending | map("#\(.n)") | join(", "))" else empty end),
    "", "## Critical path (\($path | length) items)",
    (if ($path | length) > 0 then ($path | map("#\(.)") | join(" → ")) else "- nothing open" end),
    "", "## Triage",
    ($findings | if length > 0 then map("- #\(.n): \(.problem)") | join("\n") else "- nothing to fix" end),
    "", "## Check against main (SKILL.md: links on main, designs changed since the brief, design status)",
    ([$issues[] | select((type | IN("task", "bug")) and labelled("agent-ready"))
      | "- #\(.number) brief of \(edited[:10]): " +
        ([(citations[] | "\(.path)\(if (.sections | length) > 0 then " §" + (.sections | join(", §")) else " (whole)" end)")]
         + (linked_docs - [citations[].path]) | if length > 0 then join("; ") else "links no docs" end)]
     | if length > 0 then join("\n") else "- nothing" end),
    ([$issues[] | select(labelled("feature") and .subIssuesSummary.total > 0 and .subIssuesSummary.completed == .subIssuesSummary.total)
      | (field("Links") | split("\n") | map(select(test("^[-*]\\s*\\*\\*Design:\\*\\*"))) | first // "" | [scan("docs/design/[\\w./-]+?\\.md")] | first) as $d
      | "- feature #\(.number): every sub-issue closed; design \($d // "not named")"] | join("\n") | select(. != "")),
    "", "## Open work",
    ($work | sort_by(.number) | map("- \(title(.number)) [\(state)]\n  \(describe)") | join("\n"))
  ]
| join("\n")
