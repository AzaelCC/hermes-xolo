// The demo host's sessions as `session.resume` projects them (design 0005 §4.1, §13.9, §13.10):
// rows in `_history_to_messages`'s shape, never Xolo's items, so a screen can be checked against
// the mockups without a Hermes Agent. The every-kind session follows the mockups' conversation;
// the long one is generated at start, because R17's 2,000 messages are not data to commit.
import type { TranscriptMessage } from '@xolo/hermes-client/gateway'

/** A row's label as the projection types it (`TranscriptMessage['labels']`). */
type RowLabel = NonNullable<TranscriptMessage['labels']>[number]

/** The every-kind session's first prompt, as the mockups show it. */
const USER_PROMPT = 'The upload test only fails in CI. Fix it, then chart how long the uploads take.'

const REASONING =
  'The CI runner is slower than this Mac, so the retry wrapper may be hiding a race: `uploadFile()` ' +
  'resolves when the request is sent, not when the server writes the file. I will check the call ' +
  'sites before changing anything.'

const UPLOAD_DIFF = [
  '@@ -12,4 +12,5 @@',
  ' export async function uploadFile(path: string) {',
  '   const res = await client.put(urlFor(path), body(path))',
  '-  return res',
  '+  await res.committed',
  '+  return res',
  ' }'
].join('\n')

/** The mockups' reply, holding every kind of rich content a text part draws (design 0005 §6.2-§6.7). */
const UPLOAD_REPLY = [
  "Fixed. `uploadFile()` now waits for the server to commit the file, so the next step can no longer read it too early. Two of the 50 runs before the fix took over a second, which is what tripped CI’s timeout.",
  '',
  'What changed:',
  '',
  '- `uploadFile()` awaits the server’s committed receipt.',
  '- The soak test prints the slowest runs first.',
  '- CI runs the upload test 50 times.',
  '',
  '| File | Change | Lines |',
  '|---|---|---|',
  '| `upload.ts` | wait for the commit | +2 -1 |',
  '| `upload.test.ts` | 50-run soak test | +18 -0 |',
  '',
  'The bound for one run is $T \\le 5000\\ \\text{ms}$, and the mean after the fix is',
  '',
  '$$',
  '\\bar{x} = \\frac{1}{50}\\sum_{i=1}^{50} x_i \\approx 402\\ \\text{ms}',
  '$$',
  '',
  'The fix, in TypeScript:',
  '',
  '```typescript',
  'const receipt = await uploadFile(path)',
  'await receipt.committed',
  '// Longer than the column, so the block scrolls sideways: const attempts = await soak(uploadFile, { runs: 50, timeoutMs: 5_000 })',
  '```',
  '',
  'The CI step that repeats it, in a language the highlighter does not list:',
  '',
  '```hcl',
  'pipeline "upload" {',
  '  command = "pnpm vitest run upload"',
  '  repeat  = 50',
  '}',
  '```',
  '',
  'One run, in order:',
  '',
  '```mermaid',
  'sequenceDiagram',
  '  Runner->>Host: upload(path)',
  '  Host-->>Runner: receipt',
  '  Runner->>Host: await committed',
  '```',
  '',
  'The same diagram with a broken edge, on purpose:',
  '',
  '```mermaid',
  'flowchart LR',
  '  Runner[Upload] --> Host',
  '  Host -->',
  '```',
  '',
  'The raw numbers are in `timings.csv` and the interactive version in `timings.html`. The change is [pull request 117](https://github.com/AzaelCC/hermes-xolo/pull/117), the CI run is [build 482](https://ci.example.com/atlas/482), and questions go to [ops@example.com](mailto:ops@example.com).',
  '',
  '![Upload time per run (ms), before the fix](timings.svg)',
  '',
  'MEDIA: /Users/demo/atlas/timings.svg',
  '',
  'MEDIA: /Users/demo/atlas/timings.csv',
  '',
  '::preview{file="timings.html"}'
].join('\n')

/** A bridged call's label, which the host keeps beside the row (§3.2). */
function toolLabel(text: string, name: string, app: string, action: string, emoji: string): RowLabel {
  return { kind: 'tool', app, action, emoji, text, name }
}

/**
 * The mockups' session: one finished turn with a row of every kind, then a compaction, a failed
 * turn and a plugin card, and a prompt waiting for a reply. The demo plays that reply live
 * (`turn.ts`). The delegation's tasks are not here: a stored tool row carries no `tasks`, so they
 * arrive with the live turn's `subagent.*` events (§4.1, §6.9).
 */
export function everyKindRows(now = Date.now()): TranscriptMessage[] {
  let rowId = 0
  let clock = Math.round(now / 1000) - 180
  const row = (role: string, fields: Record<string, unknown> = {}): TranscriptMessage => ({
    role,
    row_id: ++rowId,
    timestamp: (clock += 5),
    ...fields
  })

  return [
    row('user', { text: USER_PROMPT }),
    row('assistant', { text: '', reasoning: REASONING }),
    row('tool', {
      name: 'read_file',
      tool_call_id: 'call_read_upload',
      context: 'upload.ts, upload.test.ts',
      args: { path: 'upload.ts' },
      labels: [toolLabel('Read upload.ts and upload.test.ts', 'read_file', 'files', 'read', '📖')]
    }),
    row('tool', {
      name: 'search_files',
      tool_call_id: 'call_search_committed',
      context: 'src/ for "committed"',
      args: { pattern: 'committed', path: 'src' },
      labels: [toolLabel('Searched src/ for "committed" · 2 results', 'search_files', 'search', 'search', '🔎')]
    }),
    row('tool', {
      name: 'web_search',
      tool_call_id: 'call_web_vitest',
      context: 'vitest --repeat and fake timers',
      args: { query: 'vitest --repeat flaky upload fake timers' },
      labels: [toolLabel('Searched the web for "vitest --repeat"', 'web_search', 'web', 'search', '🌐')]
    }),
    row('tool', {
      name: 'patch',
      tool_call_id: 'call_patch_upload',
      context: 'upload.ts',
      args: { path: 'upload.ts', old_string: 'return res', new_string: 'await res.committed\nreturn res' },
      content: 'Successfully replaced 1 block in /Users/demo/atlas/upload.ts.',
      labels: [toolLabel('Edited upload.ts · +2 −1', 'patch', 'files', 'edit', '✏️')],
      display_metadata: { tool_result_metadata: { inline_diff: UPLOAD_DIFF } }
    }),
    row('tool', {
      name: 'write_file',
      tool_call_id: 'call_write_timings',
      context: 'timings.csv and timings.svg',
      args: { path: 'timings.csv', content: 'run,size_mb,ms,before_fix\n1,1,398,true\n' },
      content: 'Wrote 512 bytes to /Users/demo/atlas/timings.csv.',
      labels: [toolLabel('Wrote timings.csv and timings.svg', 'write_file', 'files', 'write', '📝')]
    }),
    row('tool', {
      name: 'terminal',
      tool_call_id: 'call_run_upload',
      context: 'pnpm vitest run upload --repeat 50',
      args: { command: 'pnpm vitest run upload --repeat 50' },
      labels: [toolLabel('Ran the upload test 50 times · passed', 'terminal', 'terminal', 'run', '▶️')]
    }),
    row('tool', {
      name: 'delegate_task',
      tool_call_id: 'call_delegate_profile',
      context: 'Profile the 50 MB upload path',
      args: {
        goal: 'Profile the 50 MB upload path',
        context: 'Find where the 50 MB upload spends its time, and whether the 5 s CI timeout is enough.'
      },
      labels: [toolLabel('Delegated the 50 MB profiling', 'delegate_task', 'agents', 'delegate', '🧭')]
    }),
    row('tool', {
      name: 'memory',
      tool_call_id: 'call_memory_timeout',
      context: 'CI upload timeout is 5 s',
      args: { action: 'add', target: 'memory', content: 'The CI upload test times out at 5 s.' },
      labels: [toolLabel('Remembered the CI upload timeout', 'memory', 'memory', 'write', '🧠')]
    }),
    row('assistant', { text: UPLOAD_REPLY }),
    row('system', { row_kind: 'compaction', text: 'Summary of the upload test investigation.' }),
    row('user', { text: 'Also check the 200 MB case before we ship.' }),
    row('assistant', {
      display_kind: 'failed_turn',
      text: 'The benchmark host ran out of disk space (ENOSPC) while writing the 200 MB file.',
      display_metadata: { error_surface: { retryable: true } }
    }),
    row('assistant', {
      display_kind: 'plugin_card',
      text: '[ci posted a card 6f1c2d3e4a5b]',
      display_metadata: {
        display_text: 'Build 482 passed on main: 50 upload runs, no timeouts.',
        plugin_card: { plugin_id: 'ci', card_id: 'card-482' }
      }
    }),
    row('user', { text: 'Now try it with 10 MB and 50 MB files.' })
  ]
}

/** The title R17's session carries in the demo host's list (§13.10). */
export const LARGE_SESSION_TITLE = 'Two thousand messages, for the scroll test'

/** The rows R17's session holds: 1,000 prompts, each answered (design 0005 §5.3). */
export const LARGE_SESSION_ROWS = 2000

const LARGE_SESSION_DETAILS = [
  'The file was 1 MB, and the host committed it before the next step read it.',
  'The retry wrapper did not fire; the run finished inside the timeout on its own.',
  'Two slow runs showed up, both on the runner that had a cold page cache.',
  'The upload went to the same host as the previous run, with the same receipt.',
  'The test read the file back and compared its digest with the one it uploaded.'
]

/**
 * R17's session, generated at start: 2,000 plain rows, so the list and the scroll are exercised
 * without a 2,000-row fixture in the repository. Ids and times are deterministic for a given
 * `now`; `itemsFromHistory` turns every row into one item.
 */
export function largeSessionRows(now = Date.now()): TranscriptMessage[] {
  const rows: TranscriptMessage[] = []
  const first = Math.round(now / 1000) - 2 * 24 * 60 * 60
  const turns = LARGE_SESSION_ROWS / 2
  for (let turn = 0; turn < turns; turn++) {
    const number = turn + 1
    const timestamp = first + turn * 30
    rows.push({
      role: 'user',
      text: `Run ${number} of ${turns}: did any upload time out?`,
      row_id: turn * 2 + 1,
      timestamp
    })
    const milliseconds = 380 + (number % 7) * 11
    const lead = `Run ${number} of ${turns} took ${milliseconds} ms, well inside the 5 s timeout.`
    const detail = LARGE_SESSION_DETAILS[number % LARGE_SESSION_DETAILS.length] ?? ''
    rows.push({
      role: 'assistant',
      // Every 25th reply carries a code block, so the long session has some weight to virtualize.
      text: number % 25 === 0
        ? [lead, '', '```console', `upload ${number}: ok in ${milliseconds} ms`, '```'].join('\n')
        : `${lead} ${detail}`,
      row_id: turn * 2 + 2,
      timestamp: timestamp + 12
    })
  }
  return rows
}
