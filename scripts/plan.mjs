// Reads the tracker and prints what the planner needs (.claude/skills/plan/SKILL.md): the tasks
// that can start now with their assessments, the dependency waves, the critical path, triage
// findings, and the signals an assessment starts from. It only reads: GitHub through the `gh`
// CLI, design dates through git.
//
//   node scripts/plan.mjs
//
// Run `git fetch origin` first: design dates and link checks read origin/main.

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const OWNER = 'AzaelCC'
export const REPO = 'hermes-xolo'

/** Files most tasks touch (WORKFLOW.md, Slice). Two tasks that run together must not restructure one. */
export const HOTSPOTS = ['package.json', 'pnpm-workspace.yaml', 'NOTICE', 'ARCHITECTURE.md']

/** The sections of the task form (.github/ISSUE_TEMPLATE/task.yml) a ready brief must fill. */
export const REQUIRED_SECTIONS = ['Goal', 'Design', 'In scope', 'Shared files', 'Acceptance criteria', 'How to verify']

/** The scales of a brief's assessment line, besides size (.claude/skills/plan/SKILL.md). */
export const RATINGS = {
  complexity: ['low', 'medium', 'high'],
  ambiguity: ['low', 'medium', 'high'],
  verification: ['strong', 'partial', 'weak']
}

export const TYPES = ['feature', 'task', 'bug', 'spike']
export const STALE_DAYS = 7

const DAY = 24 * 60 * 60 * 1000
const byNumber = (a, b) => a - b

/** Splits an issue form's body into its `### Heading` sections. Empty fields read as ''. */
export function parseBrief(body) {
  const sections = {}
  let heading = null
  for (const line of (body ?? '').split(/\r?\n/)) {
    const match = /^###\s+(.+?)\s*$/.exec(line)
    if (match) {
      heading = match[1]
      sections[heading] = []
    } else if (heading) {
      sections[heading].push(line)
    }
  }
  return Object.fromEntries(
    Object.entries(sections).map(([name, lines]) => {
      const text = lines.join('\n').trim()
      return [name, text === '_No response_' ? '' : text]
    })
  )
}

/** Every `docs/…/*.md` path a text links or names, once each. */
export function docPaths(text) {
  return [...new Set((text ?? '').match(/docs\/[\w./-]+?\.md\b/g) ?? [])]
}

/** Expands `5.2`–`5.4` to 5.2, 5.3, 5.4; other ranges keep their two ends. */
function expandRange(from, to) {
  const a = from.split('.')
  const b = to.split('.')
  if (a.length !== b.length || a.slice(0, -1).join('.') !== b.slice(0, -1).join('.')) return [from, to]
  const prefix = a.slice(0, -1)
  const out = []
  for (let n = Number(a.at(-1)); n <= Number(b.at(-1)); n++) out.push([...prefix, n].join('.'))
  return out
}

/**
 * The design sections a brief's Design field cites, per design: `{path: ['3.6', '4.3']}`. A
 * section belongs to the design named before it; an empty list means the whole design.
 */
export function citations(designField) {
  const cited = {}
  let current = null
  const token = /(docs\/design\/[\w.-]+?\.md)\b|§\s?(\d+(?:\.\d+)*)(?:\s*[–-]\s*§?\s?(\d+(?:\.\d+)*))?/g
  for (const [, path, from, to] of (designField ?? '').matchAll(token)) {
    if (path) {
      current = path
      cited[path] ??= []
    } else if (current) {
      for (const section of to ? expandRange(from, to) : [from]) {
        if (!cited[current].includes(section)) cited[current].push(section)
      }
    }
  }
  return cited
}

/** Docs paths the Goal says the brief writes: the design file, as "Write `docs/design/0004-x.md`". */
function writtenDocs(goalField) {
  return new Set([...(goalField ?? '').matchAll(/\bWrite\s+`?(docs\/[\w./-]+?\.md)\b`?/g)].map(([, path]) => path))
}

/**
 * Docs paths a brief relies on: those it names outside the sections listing files it writes and
 * outside the file its Goal says it writes. A design task names its own design file in the Goal
 * (.claude/skills/plan/SKILL.md, Drafting a design), and an output is not a dependency.
 */
export function linkedDocs(body) {
  const brief = parseBrief(body)
  const writes = ['In scope', 'Out of scope', 'Shared files']
  const sections = Object.keys(brief)
  if (sections.length === 0) return docPaths(body)
  const output = writtenDocs(brief.Goal)
  return docPaths(sections.filter(name => !writes.includes(name)).map(name => brief[name]).join('\n')).filter(
    path => !output.has(path)
  )
}

/**
 * The design a feature's Links section names, as `docs/design/0009-first-pre-release.md`, or null
 * when it names none. Only the Design line counts: a path elsewhere in the brief is a dependency,
 * not the feature's own design.
 */
export function featureDesign(body) {
  const line = (parseBrief(body).Links ?? '').split('\n').find(l => /^[-*]\s*\*\*Design:\*\*/.test(l)) ?? ''
  return /docs\/design\/[\w./-]+?\.md\b/.exec(line)?.[0] ?? null
}

/** The value on a design's `- **Status:**` line, such as `Accepted`, or null when it has none. */
export function designStatus(markdown) {
  return /^-\s*\*\*Status:\*\*\s+(\w+)/m.exec(markdown ?? '')?.[1] ?? null
}

/**
 * The ratings on the first line of a brief's Assessment section, such as
 * `Size M · complexity high · ambiguity low · verification partial`, or null when that line is
 * missing, incomplete or still the form's placeholder.
 */
export function assessment(body) {
  const line = (parseBrief(body).Assessment ?? '').split('\n')[0].trim()
  const size = /^Size\s+([SML])(?=\s|$)/i.exec(line)
  if (!size) return null
  const rated = { line, size: size[1].toUpperCase() }
  for (const [name, scale] of Object.entries(RATINGS)) {
    const value = new RegExp(`\\b${name}\\s+([a-z]+)(?=\\s|$)`, 'i').exec(line)?.[1].toLowerCase()
    if (!scale.includes(value)) return null
    rated[name] = value
  }
  return rated
}

/** What an assessment starts from. The planner reads the brief and the design; these are hints. */
export function signals(body) {
  const brief = parseBrief(body)
  // Flags come from what the task does, not from what it leaves out or the context it cites.
  const work = ['Goal', 'In scope', 'Acceptance criteria', 'How to verify'].map(name => brief[name] ?? '').join('\n')
  const flags = []
  if (/\b(device|Xcode|Android SDK|expo run|simulator|emulator)\b/i.test(work)) flags.push('device')
  if (/\b(XOLO_LIVE\w*|live suite|live test|real Hermes)/i.test(work)) flags.push('live host')
  if (/\b(Swift|Kotlin|Expo module|native module)\b/i.test(work)) flags.push('native')
  return {
    cited: citations(brief.Design),
    criteria: (brief['Acceptance criteria'] ?? '').match(/^\s*- \[[ xX]\]/gm)?.length ?? 0,
    scope: (brief['In scope'] ?? '').match(/^\s*[-*] /gm)?.length ?? 0,
    shared: HOTSPOTS.filter(name => (brief['Shared files'] ?? '').includes(name)),
    flags
  }
}

/**
 * Orders open work into waves: a wave holds every item whose open blockers all sit in earlier
 * waves, so the items of one wave can run in parallel. Items left over are in a cycle.
 * @param {{number: number, blockedBy: number[]}[]} items open work; blockers not among them are closed
 */
export function waves(items) {
  const open = new Set(items.map(item => item.number))
  const pending = new Map(items.map(item => [item.number, item.blockedBy.filter(b => open.has(b))]))
  const placed = new Set()
  const layers = []
  while (pending.size > 0) {
    const layer = [...pending]
      .filter(([, blockers]) => blockers.every(b => placed.has(b)))
      .map(([n]) => n)
      .sort(byNumber)
    if (layer.length === 0) break
    for (const n of layer) {
      placed.add(n)
      pending.delete(n)
    }
    layers.push(layer)
  }
  return { waves: layers, cycle: [...pending.keys()].sort(byNumber) }
}

/** The longest chain of blocked-by links through open work, first blocker first. */
export function criticalPath(items) {
  const index = new Map(items.map(item => [item.number, item]))
  const memo = new Map()
  const longestTo = n => {
    if (memo.has(n)) return memo.get(n)
    memo.set(n, [n]) // guards against cycles, which waves() reports
    let best = []
    for (const b of [...index.get(n).blockedBy].sort(byNumber)) {
      if (!index.has(b)) continue
      const path = longestTo(b)
      if (path.length > best.length) best = path
    }
    const path = [...best, n]
    memo.set(n, path)
    return path
  }
  let longest = []
  for (const n of [...index.keys()].sort(byNumber)) {
    const path = longestTo(n)
    if (path.length > longest.length) longest = path
  }
  return longest
}

/** The numbered section (`3.6`) each line of a design falls in, from its `## 3.` / `### 3.6` headings. */
export function sectionAt(markdown) {
  const owners = []
  let current = null
  for (const line of markdown.split(/\r?\n/)) {
    const match = /^#{2,6}\s+(\d+(?:\.\d+)*)\.?\s/.exec(line)
    if (match) current = match[1]
    owners.push(current)
  }
  return lineNumber => owners[Math.min(Math.max(lineNumber, 1), owners.length) - 1] ?? null
}

/**
 * The sections a `git diff -U0` touched, located in the new file. A pure deletion counts for the
 * section it was cut from.
 */
export function changedSections(diff, newMarkdown) {
  const owner = sectionAt(newMarkdown)
  const sections = new Set()
  for (const [, start, count] of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    const first = Number(start)
    const lines = count === undefined ? 1 : Number(count)
    if (lines === 0) {
      sections.add(owner(first))
      sections.add(owner(first + 1))
    }
    for (let n = first; n < first + lines; n++) sections.add(owner(n))
  }
  sections.delete(null)
  return sections
}

/** Whether a change to `changed` sections touches what a task cites (none cited: the whole design). */
export function touches(changed, cited) {
  if (cited.length === 0) return changed.size > 0
  return [...changed].some(s => cited.some(c => s === c || s.startsWith(c + '.')))
}

/** Where an item stands: in review, in progress, ready to start, blocked, or not ready. */
export function state(issue, prs) {
  const pr = prs.find(p => p.closes.includes(issue.number))
  if (pr) return pr.draft ? `draft PR #${pr.number}` : `in review, PR #${pr.number}`
  if (!issue.labels.includes('agent-ready')) return 'not ready'
  return issue.blockedBy.length > 0 ? 'blocked' : 'ready'
}

/** Ready, unblocked work with no PR yet: what can be handed to an agent now. */
export function startable(issues, prs) {
  return issues.filter(i => !i.labels.includes('feature') && state(i, prs) === 'ready')
}

/** Pairs of startable tasks that edit the same hotspot file. */
export function hotspotClashes(tasks) {
  const clashes = []
  for (const [i, a] of tasks.entries()) {
    for (const b of tasks.slice(i + 1)) {
      const both = signals(a.body).shared.filter(name => signals(b.body).shared.includes(name))
      if (both.length > 0) clashes.push({ a: a.number, b: b.number, files: both })
    }
  }
  return clashes
}

const days = (from, now) => Math.floor((now - Date.parse(from)) / DAY)
const day = iso => iso.slice(0, 10)

/**
 * Problems with the tracker the planner can propose fixes for.
 * @param issues open issues, normalised by `normalise`
 * @param prs open pull requests
 * @param exists whether a docs path is on main
 * @param changedSince `(path, iso)`: the sections of a design changed on main since then, as a Set
 * @param status `(path)`: a design's status on main, or null without one
 */
export function triage(issues, prs, { now, exists, changedSince, status }) {
  const findings = []
  const add = (number, problem) => findings.push({ number, problem })
  const index = new Map(issues.map(i => [i.number, i]))

  for (const issue of issues) {
    const { number, labels } = issue
    const type = TYPES.find(t => labels.includes(t))
    if (!type) add(number, 'no type label (feature, task, bug or spike)')
    if ((type === 'task' || type === 'spike' || type === 'bug') && !labels.some(l => l.startsWith('area:'))) {
      add(number, 'no area label')
    }
    if ((type === 'task' || type === 'feature' || type === 'spike') && !issue.milestone) add(number, 'no milestone')

    const parent = issue.parent && index.get(issue.parent)
    if (parent && parent.milestone && issue.milestone && parent.milestone !== issue.milestone) {
      add(number, `milestone "${issue.milestone}" differs from its feature #${parent.number} ("${parent.milestone}")`)
    }

    if (type === 'feature' && issue.subIssues.total > 0 && issue.subIssues.completed === issue.subIssues.total) {
      const design = featureDesign(issue.body)
      // A feature is sliced and built after its design merges; the wrap-up task marks it Implemented.
      if (design && status(design) === 'Accepted') {
        add(number, `design ${/\/(\d{4})-/.exec(design)[1]} is accepted: slice it`)
      } else {
        add(number, 'every sub-issue is closed: close the feature')
      }
    }

    if (labels.includes('decision')) {
      const last = issue.lastComment
      if (last && last.author === OWNER) {
        add(number, `\`decision\`: the maintainer answered ${days(last.at, now)} days ago; act on it, then remove the label`)
      } else {
        add(number, `\`decision\`: waiting for the maintainer for ${days(last?.at ?? issue.updatedAt, now)} days`)
      }
    }

    // A ready bug's body has been rewritten as a task brief (WORKFLOW.md, Special cases), so it
    // gets the same checks; one still in the bug form is being reproduced and is not checked.
    if (type !== 'task' && type !== 'bug') continue
    const brief = parseBrief(issue.body)
    const { cited } = signals(issue.body)
    const designs = Object.keys(cited)
    // A bug cites the design its report contradicts; only a task implements a design as a feature's child.
    if (type === 'task' && designs.length > 0 && !issue.parent) {
      add(number, `implements ${designs.join(', ')} but is not a sub-issue of a feature`)
    }
    if (!labels.includes('agent-ready')) continue

    const missing = REQUIRED_SECTIONS.filter(name => !brief[name])
    if (missing.length > 0) add(number, `\`agent-ready\` but the brief has no ${missing.join(', ')}`)
    // An assessment shapes the slicing and the hand-off; once a PR exists, both have happened.
    if (!prs.some(pr => pr.closes.includes(number))) {
      const rated = assessment(issue.body)
      if (!rated) add(number, '`agent-ready` but the brief has no assessment line')
      else if (rated.ambiguity !== 'low') add(number, `\`agent-ready\` with ${rated.ambiguity} ambiguity`)
    }
    for (const path of linkedDocs(issue.body)) {
      if (!exists(path)) add(number, `links ${path}, which is not on main`)
    }
    for (const path of designs.filter(exists)) {
      const changed = changedSince(path, issue.editedAt)
      if (!touches(changed, cited[path])) continue
      const where = cited[path].length > 0 ? [...changed].filter(s => cited[path].some(c => s === c || s.startsWith(c + '.'))) : [...changed]
      add(number, `${path} §${where.sort(numeric).join(', §')} changed on main after the brief was written (${day(issue.editedAt)})`)
    }
  }

  for (const pr of prs) {
    if (pr.closes.length === 0) add(pr.number, `PR "${pr.title}" closes no issue`)
    if (pr.draft && days(pr.updatedAt, now) >= STALE_DAYS) add(pr.number, `draft PR idle for ${days(pr.updatedAt, now)} days`)
  }
  return findings.sort((a, b) => a.number - b.number)
}

const QUERY = `
query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    issues(first: 100, states: OPEN) {
      pageInfo { hasNextPage }
      nodes {
        number title body createdAt updatedAt lastEditedAt
        labels(first: 20) { nodes { name } }
        milestone { title }
        parent { number }
        subIssuesSummary { total completed }
        blockedBy(first: 30) { nodes { number state } }
        comments(last: 1) { nodes { createdAt author { login } } }
      }
    }
    pullRequests(first: 50, states: OPEN) {
      nodes {
        number title isDraft updatedAt
        closingIssuesReferences(first: 5) { nodes { number } }
      }
    }
  }
}`

/** Flattens the GraphQL answer into the shapes the functions above take. */
export function normalise(repository) {
  const issues = repository.issues.nodes.map(node => ({
    number: node.number,
    title: node.title,
    body: node.body ?? '',
    labels: node.labels.nodes.map(l => l.name),
    milestone: node.milestone?.title ?? null,
    parent: node.parent?.number ?? null,
    subIssues: node.subIssuesSummary,
    blockedBy: node.blockedBy.nodes.filter(b => b.state === 'OPEN').map(b => b.number),
    updatedAt: node.updatedAt,
    editedAt: node.lastEditedAt ?? node.createdAt,
    lastComment: node.comments.nodes[0]
      ? { at: node.comments.nodes[0].createdAt, author: node.comments.nodes[0].author?.login ?? null }
      : null
  }))
  const prs = repository.pullRequests.nodes.map(node => ({
    number: node.number,
    title: node.title,
    draft: node.isDraft,
    updatedAt: node.updatedAt,
    closes: node.closingIssuesReferences.nodes.map(n => n.number)
  }))
  return { issues, prs, truncated: repository.issues.pageInfo.hasNextPage }
}

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** Reads designs and links from origin/main (or HEAD, without a remote), caching each answer. */
function gitDocs() {
  let ref = 'origin/main'
  try {
    run('git', ['rev-parse', '--verify', '--quiet', ref])
  } catch {
    ref = 'HEAD'
  }
  const found = new Map()
  const exists = path => {
    if (!found.has(path)) {
      try {
        run('git', ['cat-file', '-e', `${ref}:${path}`])
        found.set(path, true)
      } catch {
        found.set(path, false)
      }
    }
    return found.get(path)
  }
  const changes = new Map()
  const changedSince = (path, iso) => {
    // The commit main was at when the brief was written; no commit before then means the whole file is new.
    const base = run('git', ['rev-list', '-1', `--before=${iso}`, ref])
    const key = `${base}:${path}`
    if (!changes.has(key)) {
      const diff = base ? run('git', ['diff', '-U0', base, ref, '--', path]) : ''
      changes.set(key, diff ? changedSections(diff, run('git', ['show', `${ref}:${path}`])) : new Set())
    }
    return changes.get(key)
  }
  const statuses = new Map()
  const status = path => {
    if (!statuses.has(path)) {
      try {
        statuses.set(path, designStatus(run('git', ['show', `${ref}:${path}`])))
      } catch {
        statuses.set(path, null)
      }
    }
    return statuses.get(path)
  }
  return { ref, exists, changedSince, status }
}

const numeric = (a, b) => a.localeCompare(b, undefined, { numeric: true })

function describe(issue) {
  const s = signals(issue.body)
  const parts = [assessment(issue.body)?.line ?? 'not assessed']
  const designs = Object.entries(s.cited).map(
    ([path, sections]) => `design ${/\/(\d{4})-/.exec(path)?.[1] ?? path}${sections.map(x => ` §${x}`).join('')}`
  )
  if (designs.length > 0) parts.push(designs.join('; '))
  parts.push(`${s.criteria} criteria, ${s.scope} in scope`)
  if (s.shared.length > 0) parts.push(`shared: ${s.shared.join(', ')}`)
  if (s.flags.length > 0) parts.push(s.flags.join(', '))
  return parts.join(' · ')
}

function main() {
  let answer
  try {
    answer = JSON.parse(
      run('gh', ['api', 'graphql', '-f', `query=${QUERY}`, '-F', `owner=${OWNER}`, '-F', `repo=${REPO}`])
    )
  } catch (error) {
    console.error(`plan: gh failed: ${error.stderr?.toString().trim() || error.message}`)
    process.exit(1)
  }
  const { issues, prs, truncated } = normalise(answer.data.repository)
  const { ref, exists, changedSince, status } = gitDocs()
  const work = issues.filter(i => !i.labels.includes('feature'))
  const index = new Map(issues.map(i => [i.number, i]))
  const label = n => `#${n} ${index.get(n)?.title ?? ''}`.trim()

  console.log('# Xolo plan\n')
  console.log(`Open issues and PRs from GitHub; design dates and links from ${ref}.`)
  if (truncated) console.log('**Only the first 100 open issues were read.**')

  console.log('\n## Can start now (agent-ready, unblocked, no PR)')
  const ready = startable(issues, prs)
  console.log(ready.map(i => `- ${label(i.number)}\n  ${describe(i)}`).join('\n') || '- nothing')
  for (const clash of hotspotClashes(ready)) {
    console.log(`- Note: #${clash.a} and #${clash.b} both edit ${clash.files.join(', ')}`)
  }

  console.log('\n## Waves (each wave can run in parallel once the one before it has merged)')
  const { waves: layers, cycle } = waves(work)
  layers.forEach((layer, i) => {
    console.log(`${i + 1}. ${layer.map(n => `#${n} (${state(index.get(n), prs)})`).join(', ')}`)
  })
  if (cycle.length > 0) console.log(`- **Cycle in blocked-by links:** ${cycle.map(n => `#${n}`).join(', ')}`)

  const path = criticalPath(work)
  console.log(`\n## Critical path (${path.length} items)`)
  console.log(path.map(n => `#${n}`).join(' → ') || '- nothing open')

  console.log('\n## Triage')
  const findings = triage(issues, prs, { now: Date.now(), exists, changedSince, status })
  console.log(findings.map(f => `- #${f.number}: ${f.problem}`).join('\n') || '- nothing to fix')

  console.log('\n## Open work')
  for (const issue of work.sort((a, b) => a.number - b.number)) {
    console.log(`- ${label(issue.number)} [${state(issue, prs)}]\n  ${describe(issue)}`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
