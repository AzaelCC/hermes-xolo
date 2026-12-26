// The tasks a delegation call started, one line each under its row (design 0005 §6.9).

import type { DelegatedTask } from '../model'
import { Glyph, Spinner } from './glyph'
import { taskMeta, taskState, type TaskGlyph } from './tool-view'
import { useElapsed } from './use-elapsed'

function Mark({ glyph }: { glyph: TaskGlyph }) {
  switch (glyph) {
    case 'spinner': return <Spinner />
    case 'check': return <Glyph name="check" className="text-link" />
    // Only a task the host reported as failed looks like an error (§6.8).
    case 'failed': return <Glyph name="alert" className="text-danger" />
    case 'stopped': return <Glyph name="alert" className="text-tertiary" />
  }
}

function Task({ task, callRunning }: { task: DelegatedTask; callRunning: boolean }) {
  const { glyph } = taskState(task, callRunning)
  const elapsed = useElapsed(task.startedAt, glyph === 'spinner')
  return (
    <li className="flex items-start gap-2">
      {/* As tall as the goal's first line, so the glyph sits on it at any text size. */}
      <span className="flex h-(--xolo-leading-small) shrink-0 items-center">
        <Mark glyph={glyph} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-small font-semibold text-primary-text">{task.goal}</span>
        <span className="text-caption text-tertiary">{taskMeta(task, callRunning, elapsed)}</span>
      </span>
    </li>
  )
}

export function DelegatedTasks({ tasks, callRunning }: { tasks: readonly DelegatedTask[]; callRunning: boolean }) {
  return (
    <ul aria-label="Delegated tasks" className="m-0 flex list-none flex-col gap-2 self-stretch pb-0.5 pl-3 pr-0 pt-2">
      {tasks.map(task => <Task key={task.key} task={task} callRunning={callRunning} />)}
    </ul>
  )
}
