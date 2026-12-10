import { describe, expect, it } from 'vitest'
import {
  OWNER,
  REPO,
  assessment,
  changedSections,
  citations,
  criticalPath,
  designStatus,
  featureDesign,
  hotspotClashes,
  linkedDocs,
  normalise,
  parseBrief,
  sectionAt,
  signals,
  startable,
  state,
  touches,
  triage,
  waves
} from './plan.mjs'

const brief = ({
  goal = 'Do it.',
  design = '[design 0001](../blob/main/docs/design/0001-hermes-client.md) §4',
  context = 'See ADR 0004.',
  scope = '- `packages/hermes-client`: sign-in.',
  shared = 'none',
  criteria = '- [ ] One.\n- [ ] Two.',
  verify = '```shell\npnpm check\n```',
  assess = 'Size S · complexity low · ambiguity low · verification strong\n\n- Drivers: one module.'
} = {}) =>
  [
    '### Goal', '', goal, '',
    '### Design', '', design, '',
    '### Context', '', context, '',
    '### In scope', '', scope, '',
    '### Shared files', '', shared, '',
    '### Out of scope', '', '_No response_', '',
    '### Acceptance criteria', '', criteria, '',
    '### How to verify', '', verify, '',
    '### Assessment', '', assess
  ].join('\n')

const issue = (number, overrides = {}) => ({
  number,
  title: `Issue ${number}`,
  body: brief(),
  labels: ['task', 'agent-ready', 'area:hermes-client'],
  milestone: 'Phase 0: Foundation',
  parent: 9,
  subIssues: { total: 0, completed: 0 },
  blockedBy: [],
  updatedAt: '2026-12-01T00:00:00Z',
  editedAt: '2026-12-01T00:00:00Z',
  lastComment: null,
  ...overrides
})

const feature = issue(9, { labels: ['feature', 'area:hermes-client'], parent: null, body: 'Feature.', subIssues: { total: 2, completed: 1 } })
const featureBody = (design = '`docs/design/0009-first-pre-release.md`') =>
  [
    '### Links', '',
    '- **PRD:** [0001](../blob/main/docs/prd/0001-chat.md) R63–R64',
    `- **Design:** ${design}, to come (its first sub-issue).`,
    '- **Roadmap:** [ROADMAP.md › Phase 1](../docs/ROADMAP.md#phase-1-chat)'
  ].join('\n')
const NOW = Date.parse('2026-12-20T00:00:00Z')
const quiet = { now: NOW, exists: () => true, changedSince: () => new Set(), status: () => null }
const problems = (issues, prs = [], options = quiet) => triage(issues, prs, options).map(f => `#${f.number} ${f.problem}`)

describe('repository', () => {
  it('reads this repository, not the one GitHub redirects a moved name to', () => {
    expect({ OWNER, REPO }).toEqual({ OWNER: 'AzaelCC', REPO: 'hermes-xolo' })
  })
})

describe('parseBrief', () => {
  it('splits an issue form into its sections and reads "_No response_" as empty', () => {
    const sections = parseBrief(brief())
    expect(sections.Goal).toBe('Do it.')
    expect(sections['Out of scope']).toBe('')
    expect(sections['How to verify']).toContain('pnpm check')
  })

  it('returns nothing for a body without headings', () => {
    expect(parseBrief('Just text.')).toEqual({})
    expect(parseBrief(null)).toEqual({})
  })
})

describe('citations', () => {
  it('gives each section to the design named before it', () => {
    expect(
      citations(
        '[design 0001](../blob/main/docs/design/0001-hermes-client.md) §3.6 and §4.3; ' +
          '[design 0002](../blob/main/docs/design/0002-device-data-and-first-app.md) §7.2.'
      )
    ).toEqual({ 'docs/design/0001-hermes-client.md': ['3.6', '4.3'], 'docs/design/0002-device-data-and-first-app.md': ['7.2'] })
  })

  it('expands ranges within one section and keeps the ends of others', () => {
    expect(citations('docs/design/0002-x.md §5.2–§5.4, §6 - §7')).toEqual({ 'docs/design/0002-x.md': ['5.2', '5.3', '5.4', '6', '7'] })
  })

  it('cites the whole design when no section follows it, and ignores sections before any design', () => {
    expect(citations('§3 of docs/design/0001-x.md')).toEqual({ 'docs/design/0001-x.md': [] })
    expect(citations('none')).toEqual({})
  })
})

describe('assessment', () => {
  it('reads the ratings on the first line of the Assessment section', () => {
    expect(assessment(brief({ assess: 'size m · Complexity HIGH · ambiguity low · verification partial\n\n- Risk: a race.' }))).toEqual({
      line: 'size m · Complexity HIGH · ambiguity low · verification partial',
      size: 'M',
      complexity: 'high',
      ambiguity: 'low',
      verification: 'partial'
    })
  })

  it('reads none from a missing section, the form placeholder, an incomplete line or an unknown value', () => {
    const placeholder = 'Size S/M/L · complexity low/medium/high · ambiguity low/medium/high · verification strong/partial/weak'
    expect(assessment(brief().replace(/\n\n### Assessment[\s\S]*$/, ''))).toBeNull()
    expect(assessment(brief({ assess: '_No response_' }))).toBeNull()
    expect(assessment(brief({ assess: placeholder }))).toBeNull()
    expect(assessment(brief({ assess: 'Size M · complexity high · ambiguity low' }))).toBeNull()
    expect(assessment(brief({ assess: 'Size XL · complexity high · ambiguity low · verification partial' }))).toBeNull()
    expect(assessment(brief({ assess: 'Size M · complexity huge · ambiguity low · verification partial' }))).toBeNull()
  })
})

describe('signals', () => {
  it('counts criteria and scope, and names the hotspot files', () => {
    const s = signals(brief({ shared: '`docs/ARCHITECTURE.md` (a line) and the root `package.json`', scope: '- a\n- b\n* c' }))
    expect(s.criteria).toBe(2)
    expect(s.scope).toBe(3)
    expect(s.shared).toEqual(['package.json', 'ARCHITECTURE.md'])
    expect(s.cited).toEqual({ 'docs/design/0001-hermes-client.md': ['4'] })
  })

  it('flags devices, the live host and native code from the work, not from what is out of scope', () => {
    expect(signals(brief({ scope: '- A Kotlin and Swift Expo module.', verify: 'expo run:android --device\nXOLO_LIVE_URL=… pnpm test:live' })).flags)
      .toEqual(['device', 'live host', 'native'])
    expect(signals(brief().replace('_No response_', 'A Swift module on a device.')).flags).toEqual([])
  })
})

describe('linkedDocs', () => {
  it('skips docs the task writes', () => {
    const body = brief({ scope: '- `docs/LIVE_TESTS.md`: how to run it.', design: 'docs/design/0001-x.md §9' })
    expect(linkedDocs(body)).toEqual(['docs/design/0001-x.md'])
  })

  it('skips the design file the Goal says it writes, but keeps the files it builds on', () => {
    const body = brief({
      goal: 'Write `docs/design/0004-sessions-and-history.md`: how sessions work.',
      design: 'docs/design/0002-device-data-and-first-app.md §3'
    })
    expect(linkedDocs(body)).toEqual(['docs/design/0002-device-data-and-first-app.md'])
  })
})

describe('featureDesign and designStatus', () => {
  it('reads the Design line of a feature\u2019s Links section', () => {
    expect(featureDesign(featureBody())).toBe('docs/design/0009-first-pre-release.md')
    expect(featureDesign(featureBody('to come'))).toBeNull()
    expect(featureDesign('Feature with no links.')).toBeNull()
  })

  it('reads a design\u2019s status line, and none from a file without one', () => {
    expect(designStatus('# Design\n\n- **Status:** Accepted\n')).toBe('Accepted')
    expect(designStatus('# Design\n\n- **Status:** Implemented\n')).toBe('Implemented')
    expect(designStatus('# Design\n')).toBeNull()
    expect(designStatus(null)).toBeNull()
  })
})

describe('waves', () => {
  it('layers work so each wave depends only on earlier ones', () => {
    const items = [
      { number: 35, blockedBy: [] },
      { number: 36, blockedBy: [35] },
      { number: 42, blockedBy: [35] },
      { number: 43, blockedBy: [37, 42] },
      { number: 37, blockedBy: [36] }
    ]
    expect(waves(items)).toEqual({ waves: [[35], [36, 42], [37], [43]], cycle: [] })
  })

  it('ignores blockers that are no longer open', () => {
    expect(waves([{ number: 36, blockedBy: [35] }]).waves).toEqual([[36]])
  })

  it('reports a cycle instead of looping', () => {
    const items = [
      { number: 1, blockedBy: [] },
      { number: 2, blockedBy: [3] },
      { number: 3, blockedBy: [2] }
    ]
    expect(waves(items)).toEqual({ waves: [[1]], cycle: [2, 3] })
  })
})

describe('criticalPath', () => {
  it('finds the longest chain, first blocker first', () => {
    const items = [
      { number: 35, blockedBy: [] },
      { number: 36, blockedBy: [35] },
      { number: 37, blockedBy: [36] },
      { number: 42, blockedBy: [35] },
      { number: 43, blockedBy: [37, 42] }
    ]
    expect(criticalPath(items)).toEqual([35, 36, 37, 43])
  })

  it('terminates on a cycle', () => {
    expect(criticalPath([{ number: 1, blockedBy: [2] }, { number: 2, blockedBy: [1] }]).length).toBeGreaterThan(0)
  })

  it('is empty with no open work', () => {
    expect(criticalPath([])).toEqual([])
  })
})

describe('state and startable', () => {
  const prs = [
    { number: 60, title: 'Draft', draft: true, updatedAt: '2026-12-19T00:00:00Z', closes: [2] },
    { number: 61, title: 'Ready', draft: false, updatedAt: '2026-12-19T00:00:00Z', closes: [3] }
  ]
  const items = [
    issue(1),
    issue(2),
    issue(3),
    issue(4, { blockedBy: [1] }),
    issue(5, { labels: ['task', 'area:app'] }),
    feature
  ]

  it('names where each item stands', () => {
    expect(items.map(i => state(i, prs))).toEqual(['ready', 'draft PR #60', 'in review, PR #61', 'blocked', 'not ready', 'not ready'])
  })

  it('offers only ready, unblocked work with no PR', () => {
    expect(startable(items, prs).map(i => i.number)).toEqual([1])
  })
})

describe('hotspotClashes', () => {
  it('pairs tasks that edit the same hotspot file', () => {
    const tasks = [
      issue(1, { body: brief({ shared: '`docs/ARCHITECTURE.md`' }) }),
      issue(2, { body: brief({ shared: '`docs/ARCHITECTURE.md`, `NOTICE`' }) }),
      issue(3, { body: brief({ shared: 'none' }) })
    ]
    expect(hotspotClashes(tasks)).toEqual([{ a: 1, b: 2, files: ['ARCHITECTURE.md'] }])
  })
})

const design = ['# Design', '', '## 1. Context', 'a', '## 3. Foundation', 'b', '### 3.6 Adapters', 'c', 'd', '## 4. Sign-in', 'e'].join('\n')

describe('sectionAt and changedSections', () => {
  it('maps each line to the numbered section it falls in', () => {
    const at = sectionAt(design)
    expect([1, 3, 6, 8, 11].map(at)).toEqual([null, '1', '3', '3.6', '4'])
  })

  it('locates added, changed and deleted lines in the new file', () => {
    const diff = [
      'diff --git a/x.md b/x.md',
      '@@ -6 +6 @@',
      '-old b',
      '+b',
      '@@ -9,0 +9,2 @@',
      '+d',
      '+e',
      '@@ -14,3 +10,0 @@',
      '-gone'
    ].join('\n')
    expect([...changedSections(diff, design)].sort()).toEqual(['3', '3.6', '4'])
  })
})

describe('touches', () => {
  it('matches a cited section and its subsections only', () => {
    expect(touches(new Set(['3.6']), ['3'])).toBe(true)
    expect(touches(new Set(['3']), ['3.6'])).toBe(false)
    expect(touches(new Set(['11']), ['1'])).toBe(false)
  })

  it('treats a design cited without sections as cited whole', () => {
    expect(touches(new Set(['11']), [])).toBe(true)
    expect(touches(new Set(), [])).toBe(false)
  })
})

describe('triage', () => {
  it('passes a well-kept tracker', () => {
    expect(problems([feature, issue(1)])).toEqual([])
  })

  it('finds missing type, area and milestone labels', () => {
    expect(problems([issue(1, { labels: [] }), issue(2, { labels: ['task'], milestone: null, body: brief({ design: 'none' }) })])).toEqual([
      '#1 no type label (feature, task, bug or spike)',
      '#2 no area label',
      '#2 no milestone'
    ])
  })

  it('finds a task that implements a design outside any feature, or in another milestone than its feature', () => {
    expect(problems([feature, issue(1, { parent: null }), issue(2, { milestone: 'Phase 1: Chat' })])).toEqual([
      '#1 implements docs/design/0001-hermes-client.md but is not a sub-issue of a feature',
      '#2 milestone "Phase 1: Chat" differs from its feature #9 ("Phase 0: Foundation")'
    ])
  })

  it('finds an agent-ready brief with empty sections, but not one still being written', () => {
    const empty = brief({ criteria: '', verify: '' })
    expect(problems([feature, issue(1, { body: empty }), issue(2, { body: empty, labels: ['task', 'area:app'] })])).toEqual([
      '#1 `agent-ready` but the brief has no Acceptance criteria, How to verify'
    ])
  })

  it('finds an agent-ready brief with no assessment, or one with ambiguity left, but not one still being written or already started', () => {
    const unassessed = brief({ assess: '_No response_' })
    const open = brief({ assess: 'Size M · complexity low · ambiguity medium · verification strong' })
    const started = [{ number: 60, title: 'Started', draft: true, updatedAt: '2026-12-19T00:00:00Z', closes: [4] }]
    const issues = [
      feature,
      issue(1, { body: unassessed }),
      issue(2, { body: open }),
      issue(3, { body: unassessed, labels: ['task', 'area:app'] }),
      issue(4, { body: unassessed })
    ]
    expect(problems(issues, started)).toEqual([
      '#1 `agent-ready` but the brief has no assessment line',
      '#2 `agent-ready` with medium ambiguity'
    ])
  })

  it('finds an agent-ready bug with no assessment line, as for a task', () => {
    const bug = { labels: ['bug', 'agent-ready', 'area:app'], parent: null }
    expect(problems([issue(1, { ...bug, body: brief({ assess: '_No response_' }) })])).toEqual([
      '#1 `agent-ready` but the brief has no assessment line'
    ])
  })

  it('finds an agent-ready bug missing a task section, but not a bug still in the bug form', () => {
    const bug = { labels: ['bug', 'agent-ready', 'area:app'], parent: null }
    const filed = ['### What happened', '', 'It crashes.', '', '### Steps to reproduce', '', 'Open it.'].join('\n')
    const issues = [
      issue(1, { ...bug, body: brief({ criteria: '', verify: '' }) }),
      issue(2, { ...bug, labels: ['bug', 'area:app'], body: filed })
    ]
    // Issue 1 otherwise passes, its cited design notwithstanding; issue 2 is still in the bug form.
    expect(problems(issues)).toEqual(['#1 `agent-ready` but the brief has no Acceptance criteria, How to verify'])
  })

  it('finds a link that is not on main', () => {
    const options = { ...quiet, exists: path => path !== 'docs/design/0001-hermes-client.md' }
    expect(problems([feature, issue(1)], [], options)).toEqual(['#1 links docs/design/0001-hermes-client.md, which is not on main'])
  })

  it('does not flag the design file a Goal writes, but flags an unmerged link in Design or Context', () => {
    const goal = 'Write `docs/design/0004-sessions-and-history.md`: how sessions work.'
    const options = {
      ...quiet,
      exists: path => path === 'docs/design/0004-sessions-and-history.md' || path === 'docs/design/0001-hermes-client.md'
    }
    expect(
      problems(
        [
          feature,
          issue(1, { body: brief({ goal, design: 'docs/design/0005-transcript.md §4' }) }),
          issue(2, { body: brief({ goal, context: 'Builds on docs/design/0006-approvals-and-questions.md.' }) }),
          issue(3, { body: brief({ goal }) })
        ],
        [],
        options
      )
    ).toEqual([
      '#1 links docs/design/0005-transcript.md, which is not on main',
      '#2 links docs/design/0006-approvals-and-questions.md, which is not on main'
    ])
  })

  it('finds a design change since the brief, only in the sections it cites', () => {
    const asked = []
    const changedSince = (path, iso) => {
      asked.push([path, iso])
      return new Set(['4.5', '11'])
    }
    const options = { ...quiet, changedSince }
    expect(problems([feature, issue(1), issue(2, { body: brief({ design: 'docs/design/0001-hermes-client.md §6' }) })], [], options)).toEqual([
      '#1 docs/design/0001-hermes-client.md §4.5 changed on main after the brief was written (2026-12-01)'
    ])
    expect(asked[0]).toEqual(['docs/design/0001-hermes-client.md', '2026-12-01T00:00:00Z'])
  })

  it('tells a decision waiting on the maintainer from one they answered', () => {
    const waiting = issue(1, { labels: ['task', 'decision', 'area:app'], lastComment: { at: '2026-12-10T00:00:00Z', author: 'an-agent' } })
    const answered = issue(2, { labels: ['task', 'decision', 'area:app'], lastComment: { at: '2026-12-18T00:00:00Z', author: OWNER } })
    expect(problems([feature, waiting, answered])).toEqual([
      '#1 `decision`: waiting for the maintainer for 10 days',
      '#2 `decision`: the maintainer answered 2 days ago; act on it, then remove the label'
    ])
  })

  it('finds a feature whose tasks are all closed', () => {
    expect(problems([{ ...feature, subIssues: { total: 2, completed: 2 } }])).toEqual(['#9 every sub-issue is closed: close the feature'])
  })

  it('tells the planner to slice a feature whose design is accepted', () => {
    const closed = { ...feature, body: featureBody(), subIssues: { total: 2, completed: 2 } }
    expect(problems([closed], [], { ...quiet, status: () => 'Accepted' })).toEqual(['#9 design 0009 is accepted: slice it'])
  })

  it('closes a feature whose design is implemented, missing, not yet on main or still draft', () => {
    const closed = { ...feature, body: featureBody(), subIssues: { total: 2, completed: 2 } }
    expect(problems([closed], [], { ...quiet, status: () => 'Implemented' })).toEqual(['#9 every sub-issue is closed: close the feature'])
    expect(problems([closed], [], { ...quiet, status: () => 'Draft' })).toEqual(['#9 every sub-issue is closed: close the feature'])
    expect(problems([closed], [], { ...quiet, status: () => null })).toEqual(['#9 every sub-issue is closed: close the feature'])
  })

  it('closes a feature with no linked design', () => {
    const closed = { ...feature, subIssues: { total: 2, completed: 2 } }
    expect(problems([closed], [], { ...quiet, status: () => 'Accepted' })).toEqual(['#9 every sub-issue is closed: close the feature'])
  })

  it('finds idle drafts and PRs that close nothing', () => {
    const prs = [
      { number: 60, title: 'Idle', draft: true, updatedAt: '2026-12-10T00:00:00Z', closes: [1] },
      { number: 61, title: 'Orphan', draft: false, updatedAt: '2026-12-19T00:00:00Z', closes: [] }
    ]
    expect(problems([feature, issue(1)], prs)).toEqual(['#60 draft PR idle for 10 days', '#61 PR "Orphan" closes no issue'])
  })
})

describe('normalise', () => {
  it('keeps open blockers only and falls back to the creation date for edits', () => {
    const { issues, prs, truncated } = normalise({
      issues: {
        pageInfo: { hasNextPage: false },
        nodes: [
          {
            number: 36, title: 'T', body: null, createdAt: '2026-12-07T00:00:00Z', updatedAt: '2026-12-08T00:00:00Z', lastEditedAt: null,
            labels: { nodes: [{ name: 'task' }] }, milestone: null, parent: { number: 9 },
            subIssuesSummary: { total: 0, completed: 0 },
            blockedBy: { nodes: [{ number: 35, state: 'CLOSED' }, { number: 34, state: 'OPEN' }] },
            comments: { nodes: [{ createdAt: '2026-12-08T00:00:00Z', author: null }] }
          }
        ]
      },
      pullRequests: { nodes: [{ number: 60, title: 'P', isDraft: true, updatedAt: '2026-12-08T00:00:00Z', closingIssuesReferences: { nodes: [{ number: 36 }] } }] }
    })
    expect(issues[0]).toMatchObject({ body: '', blockedBy: [34], editedAt: '2026-12-07T00:00:00Z', parent: 9, lastComment: { author: null } })
    expect(prs).toEqual([{ number: 60, title: 'P', draft: true, updatedAt: '2026-12-08T00:00:00Z', closes: [36] }])
    expect(truncated).toBe(false)
  })
})
