// The turn the demo plays in the every-kind session when a prompt is sent (design 0005 §13.9):
// a read that runs and completes, a command that fails, a delegation with two tasks, status lines,
// reasoning and a streamed reply. The demo emits these events on timers (`demo.ts`); a test applies
// them with `applyEvent`, so the mockups' running states can be checked without a Hermes Agent.
import type { GatewayEvent } from '@xolo/hermes-client/gateway'

/** One event of the scripted turn, at a time relative to its `message.start`. */
export interface DemoTurnStep {
  /** Milliseconds after the turn starts. */
  at: number
  event: Omit<GatewayEvent, 'session_id'>
}

/** Between two chunks of a scripted reply, and from the last chunk to `message.complete`. */
export const CHUNK_MS = 60
export const SETTLE_MS = 300

/** The reply the scripted turn streams, answering the prompt the demo session ends with. */
export const DEMO_TURN_REPLY = [
  'Both sizes upload cleanly now. The 50 MB file is the slow one: 8.4 s median against 1.9 s for 10 MB, and one of the 50 runs needed a retry.',
  '',
  '| Size | Median | Timeouts |',
  '|---|---|---|',
  '| 10 MB | 1.9 s | 0 |',
  '| 50 MB | 8.4 s | 1 |',
  '',
  'I left the benchmark at `bench/upload.mjs`; run it with `node bench/upload.mjs --size 50mb`.'
].join('\n')

const BENCH_OUTPUT = [
  'uploading 50 MB, 50 runs',
  '',
  ...Array.from({ length: 50 }, (_, run) => `run ${run + 1}/50  ${run === 30 ? '30000 ms  timeout' : `${8_200 + ((run * 97) % 500)} ms  ok`}`),
  '',
  'error: The benchmark timed out after 30 s.'
].join('\n')

/** The first text chunk's time: after the delegation, so the running states are visible first. */
const TEXT_AT = 8600

const THINKING = [
  'The 50 MB path is the slow one. ',
  'The timeout came from the **host cap**, not the upload itself, ',
  'so the benchmark can stay as it is.'
]

/**
 * The scripted turn, with its `turn_id` and tool ids under `turnId`, so a turn played twice is two
 * turns to the model. Steps are in time order: `at` never decreases.
 */
export function demoTurnScript(turnId: string): DemoTurnStep[] {
  const read = `${turnId}/read`
  const bench = `${turnId}/bench`
  const delegate = `${turnId}/delegate`
  const steps: DemoTurnStep[] = []
  const add = (at: number, event: Omit<GatewayEvent, 'session_id'>): void => {
    steps.push({ at, event })
  }

  add(0, { type: 'message.start', payload: { turn_id: turnId } })
  add(100, { type: 'status.update', payload: { kind: 'status', text: 'Reading the benchmark script' } })
  add(200, {
    type: 'tool.start',
    payload: { tool_id: read, name: 'read_file', context: 'bench/upload.mjs', args: { path: 'bench/upload.mjs' } }
  })
  add(700, {
    type: 'tool.complete',
    payload: {
      tool_id: read,
      name: 'read_file',
      summary: 'Read bench/upload.mjs',
      result_text: 'export async function benchmark(sizeMb) {\n  // ...\n}\n',
      duration_s: 0.4
    }
  })
  add(800, { type: 'status.update', payload: { kind: 'status', text: 'Running the 50 MB benchmark' } })
  add(900, {
    type: 'tool.start',
    payload: {
      tool_id: bench,
      name: 'terminal',
      context: 'node bench/upload.mjs --size 50mb',
      args: { command: 'node bench/upload.mjs --size 50mb' }
    }
  })
  add(1400, {
    type: 'tool.progress',
    payload: { tool_id: bench, name: 'terminal', progress: 20, total: 50, message: 'Uploading 20 of 50 MB' }
  })
  add(2100, {
    type: 'tool.progress',
    payload: { tool_id: bench, name: 'terminal', progress: 42, total: 50, message: 'Uploading 42 of 50 MB' }
  })
  add(2800, {
    type: 'tool.complete',
    payload: {
      tool_id: bench,
      name: 'terminal',
      error: 'The benchmark timed out after 30 s.',
      // Longer than an opened row's preview, so Show all has something to open (design 0005 §6.8).
      result_text: BENCH_OUTPUT,
      duration_s: 1.9
    }
  })
  add(2900, { type: 'status.update', payload: { kind: 'status', text: 'Delegating the profiling work' } })
  add(3000, {
    type: 'tool.start',
    payload: {
      tool_id: delegate,
      name: 'delegate_task',
      context: 'Profile the 50 MB upload path',
      args: {
        goal: 'Profile the 50 MB upload path',
        context: 'Find where the 50 MB upload spends its time, and whether the 5 s CI timeout is enough.'
      }
    }
  })
  add(3200, {
    type: 'subagent.start',
    payload: {
      goal: 'Find every caller of uploadFile()',
      task_index: 0,
      task_count: 2,
      subagent_id: 'demo-agent-1',
      status: 'running'
    }
  })
  add(3300, {
    type: 'subagent.start',
    payload: {
      goal: 'Benchmark uploads of 10 MB and 50 MB',
      task_index: 1,
      task_count: 2,
      subagent_id: 'demo-agent-2',
      status: 'running'
    }
  })
  add(3900, {
    type: 'subagent.tool',
    payload: {
      goal: 'Find every caller of uploadFile()',
      task_index: 0,
      task_count: 2,
      subagent_id: 'demo-agent-1',
      tool_name: 'search_files',
      tool_preview: 'Searched src/ for uploadFile'
    }
  })
  add(4200, {
    type: 'subagent.progress',
    payload: {
      goal: 'Benchmark uploads of 10 MB and 50 MB',
      task_index: 1,
      task_count: 2,
      subagent_id: 'demo-agent-2',
      tool_preview: 'node bench/upload.mjs --size 50mb'
    }
  })
  add(4400, {
    type: 'subagent.complete',
    payload: {
      goal: 'Find every caller of uploadFile()',
      task_index: 0,
      task_count: 2,
      subagent_id: 'demo-agent-1',
      status: 'completed',
      summary: '3 callers, all in src/sync/',
      duration_seconds: 14
    }
  })
  add(4480, {
    type: 'subagent.complete',
    payload: {
      goal: 'Benchmark uploads of 10 MB and 50 MB',
      task_index: 1,
      task_count: 2,
      subagent_id: 'demo-agent-2',
      status: 'completed',
      summary: '8.4 s median at 50 MB; one timeout',
      duration_seconds: 31
    }
  })
  add(4520, {
    type: 'tool.complete',
    payload: { tool_id: delegate, name: 'delegate_task', summary: 'Profiled both upload sizes', duration_s: 31 }
  })
  // Long enough to see the thinking open, before the reply text folds it (design 0005 §6.10).
  THINKING.forEach((text, index) => {
    add(4560 + index * 1300, { type: 'reasoning.delta', payload: { text } })
  })

  // The reply itself, in the host's chunks: each carries the offset of the segment it appends to.
  const chunks = DEMO_TURN_REPLY.match(/\S+\s*/g) ?? [DEMO_TURN_REPLY]
  let offset = 0
  chunks.forEach((chunk, index) => {
    add(TEXT_AT + index * CHUNK_MS, {
      type: 'message.delta',
      payload: { turn_id: turnId, text: chunk, segment: 0, offset }
    })
    offset += chunk.length
  })
  add(TEXT_AT + chunks.length * CHUNK_MS + SETTLE_MS, {
    type: 'message.complete',
    payload: { text: DEMO_TURN_REPLY, status: 'complete' }
  })
  return steps
}
