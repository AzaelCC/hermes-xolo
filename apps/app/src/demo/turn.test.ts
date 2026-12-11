import type { GatewayEvent } from '@xolo/hermes-client/gateway'
import { expect, it } from 'vitest'
import { applyEvent } from '../transcript/events'
import type { ToolPart, TranscriptState, TurnItem } from '../transcript/model'
import { DEMO_TURN_REPLY, demoTurnScript } from './turn'

const SESSION = 'run-s1'
const NOW = 1_700_000_000_000
const TURN_ID = 'demo-turn-1'

const script = demoTurnScript(TURN_ID)
const states = script.reduce<TranscriptState[]>((all, step) => {
  const previous = all.at(-1) ?? { items: [] }
  return [...all, applyEvent(previous, { ...step.event, session_id: SESSION }, NOW + step.at)]
}, [])

/** The items' turn, while one is drawn. */
function turnOf(state: TranscriptState | undefined): TurnItem | undefined {
  return state?.items.find((item): item is TurnItem => item.kind === 'turn')
}

/** The turn's part for `toolId`, which the script names `${TURN_ID}/…`. */
function toolOf(state: TranscriptState | undefined, name: string): ToolPart | undefined {
  return turnOf(state)?.parts.find(
    (part): part is ToolPart => part.kind === 'tool' && part.id === `tool:${TURN_ID}/${name}`
  )
}

/** The state right after the first event of a type, so a running frame can be checked. */
function after(type: GatewayEvent['type'], index = 0): TranscriptState {
  const at = script
    .map((step, position) => ({ step, position }))
    .filter(({ step }) => step.event.type === type)
    .at(index)
  if (at === undefined) throw new Error(`The script has no ${type} event ${index}`)
  return states[at.position] ?? { items: [] }
}

it('opens a running turn under the id the demo gave it', () => {
  expect(turnOf(states[0])).toMatchObject({
    kind: 'turn',
    state: 'running',
    turnId: TURN_ID,
    startedAt: NOW,
    parts: []
  })
})

it('passes through a tool that runs and then completes', () => {
  expect(toolOf(after('tool.start'), 'read')).toMatchObject({
    kind: 'tool',
    toolKind: 'read',
    context: 'bench/upload.mjs',
    args: { path: 'bench/upload.mjs' },
    state: 'running',
    startedAt: NOW + 200
  })

  expect(toolOf(after('tool.complete'), 'read')).toMatchObject({
    state: 'done',
    summary: 'Read bench/upload.mjs',
    output: expect.stringContaining('export async function benchmark'),
    durationS: 0.4
  })
})

it('shows the latest status while the turn works', () => {
  expect(turnOf(after('status.update'))?.status).toEqual({
    kind: 'status',
    text: 'Reading the benchmark script'
  })
  expect(turnOf(after('status.update', 1))?.status?.text).toBe('Running the 50 MB benchmark')
})

it('runs a command that fails, with its progress before it', () => {
  expect(toolOf(after('tool.progress'), 'bench')?.progress).toEqual({
    message: 'Uploading 20 of 50 MB',
    percent: 40
  })
  const failed = toolOf(after('tool.complete', 1), 'bench')
  expect(failed).toMatchObject({ toolKind: 'run', state: 'failed', durationS: 1.9 })
})

it('runs a delegation with two tasks, one finishing while the other still runs', () => {
  expect(toolOf(after('subagent.start', 1), 'delegate')).toMatchObject({
    toolKind: 'delegate',
    state: 'running',
    tasks: [
      { key: 'demo-agent-1', goal: 'Find every caller of uploadFile()', status: 'running' },
      { key: 'demo-agent-2', goal: 'Benchmark uploads of 10 MB and 50 MB', status: 'running' }
    ]
  })
  const firstDone = toolOf(after('subagent.complete'), 'delegate')
  expect(firstDone?.tasks?.[0]).toMatchObject({
    status: 'completed',
    summary: '3 callers, all in src/sync/',
    durationS: 14
  })
  expect(firstDone?.tasks?.[1]).toMatchObject({
    status: 'running',
    now: 'node bench/upload.mjs --size 50mb'
  })
})

it('streams the reply, then ends the turn complete', () => {
  const completing = script.findIndex(step => step.event.type === 'message.complete')
  const before = states[completing - 1]
  const streamed = turnOf(before)?.parts.at(-1)
  expect(streamed).toMatchObject({ kind: 'text', streaming: true, text: DEMO_TURN_REPLY })

  const final = states.at(-1) ?? { items: [] }
  const turn = turnOf(final)
  expect(final.openTurn).toBeUndefined()
  expect(turn).toMatchObject({ state: 'complete', turnId: TURN_ID, endedAt: NOW + (script.at(-1)?.at ?? 0) })
  expect(turn?.parts.at(-1)).toEqual({
    kind: 'text',
    id: 'start/turn/0/text/0',
    segment: 0,
    text: DEMO_TURN_REPLY,
    streaming: false
  })
  expect(turn?.parts.filter(part => part.kind === 'tool').every(part => part.state !== 'running')).toBe(
    true
  )
  expect(turn?.parts.find(part => part.kind === 'reasoning')).toMatchObject({ streaming: false })
  expect(toolOf(final, 'delegate')?.tasks?.map(task => task.status)).toEqual([
    'completed',
    'completed'
  ])
})

it('scripts its steps in time order, under the turn’s own ids', () => {
  expect(script.map(step => step.at)).toEqual([...script.map(step => step.at)].sort((a, b) => a - b))
  expect(script[0]?.event.payload).toEqual({ turn_id: TURN_ID })
  expect(script.map(step => step.event.type)).toContain('subagent.progress')
  expect(demoTurnScript('another-turn')[0]?.event.payload).toEqual({ turn_id: 'another-turn' })
})
