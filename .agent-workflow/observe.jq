# Read-only host adapter. See docs/REVIEW.md §7. Never run the PR's copy.
def present: type == "string" and test("\\S");
def bound:
  .current as $c | .verdict as $v
  | ($c | all(.repository,.head_sha,.base_sha,.brief_revision; present)
      and (.pr_number | type == "number" and . > 0 and floor == .)
      and (.evidence_refs | type == "array" and length > 0 and all(.[]; present)))
    and all(["repository","pr_number","head_sha","base_sha","brief_revision","evidence_refs"][];
            . as $key | $v[$key] == $c[$key]);

# Select one protected source. An invalid or mixed source has no fallback.
def review_verdict:
  if has("reviewer") or has("reviews") or has("review_session") then
    .reviews[0] as $review
    | if (has("reviewer_app") or has("checks") | not)
        and (.reviews | type == "array" and length == 1)
        and all(.reviewer,.review_session,.integration; present)
        and ([.author,.orchestrator,.reviewer,.integration] | unique | length == 4)
        and $review.principal == .reviewer and $review.session == .review_session
        and $review.status == "completed" and $review.conclusion == "success"
      then $review.verdict else null end
  else
    .checks[0] as $check
    | if (.reviewer_app | type == "number" and . > 0 and floor == .)
        and (.checks | type == "array" and length == 1)
        and $check.app.id == .reviewer_app and $check.name == "Independent review"
        and $check.status == "completed" and $check.conclusion == "success"
        and $check.head_sha == .current.head_sha
      then ($check.output.text | fromjson) else null end
  end;

def authenticated:
  all(.requester,.author,.orchestrator,.grant.run_id,.grant.revision; present)
    and .author != .orchestrator
    and .requester == (if .actor == "author" then .author else .orchestrator end)
    and .tested_head == .current.head_sha and .tested_base == .current.base_sha
    and .up_to_date == true;

def ready:
  .enabled == true and .ci == "passed" and authenticated and .criteria_met == true and .disputed == false
  and .verdict.open_blocking == 0 and .verdict.open_should_fix == 0
  and .grant.revoked == false and (.now | type == "number")
  and (.grant.expires | type == "number") and .now < .grant.expires
  and .actor == .grant.role and (.actor == "author" or .actor == "orchestrator")
  and (.files | type == "array" and length > 0 and all(.[]; present))
  and (.policy.protected | type == "array" and all(.[]; present))
  and bound;

def protected:
  .policy.protected as $paths
  | any(.files[]; . as $file
      | any($paths[]; . as $path
          | . == $file or (endswith("/") and ($file | startswith($path)))));

def decide:
  if .disputed == true or .fork == true then "maintainer"
  elif .fork != false or (ready | not) then "deny"
  elif any(.brief_risk,.policy.risk,.verdict.risk; . != "low" and . != "medium")
    or protected
    then "maintainer"
  elif .verdict.verification == "strong" then
    if .actor == "author" then "author" else "deny" end
  elif .verdict.verification == "partial" or .verdict.verification == "weak" then
    if .actor != "orchestrator" then "deny"
    elif .decision.action == "merge" and (.decision.reason | present)
      then "orchestrator"
    else "maintainer" end
  else "deny" end;

# The host saves the first snapshot and independently refreshes it before recording.
def observe($input_record):
  . as $pr | $input_record
  | (try (
      if .requested != .fresh or $pr.state != "open" or $pr.draft != false
        or (.fresh.branch | present | not) or $pr.base.ref != .fresh.branch
        or $pr.number != .fresh.current.pr_number or $pr.base.repo.full_name != .fresh.current.repository
        or $pr.head.sha != .fresh.current.head_sha or $pr.base.sha != .fresh.current.base_sha
        or ($pr.head.repo.full_name | present | not) then "deny"
      elif $pr.head.repo.full_name != $pr.base.repo.full_name then "maintainer"
      else .fresh
        | .now = $input_record.now
        | .verdict = review_verdict
        | decide
      end
    ) catch "deny") as $result
  | .requested
  | {run_id:.grant.run_id, revision:.grant.revision, actor, requester,
     repository:.current.repository, pr_number:.current.pr_number,
     head:.current.head_sha, base:.current.base_sha, recommendation:$result, effect:"none"};

# Host-only input. Build the body for a single immediate submission, never a queued merge.
def squash_request($record):
  observe($record) as $result
  | if $record.fresh.delegation == true and $record.fresh.protections_verified == true
       and $record.fresh.observations_matched == true and $record.fresh.grant.merge == true
       and ($result.recommendation == "author" or $result.recommendation == "orchestrator")
    then {sha:$result.head, merge_method:"squash"}
    else null end;
