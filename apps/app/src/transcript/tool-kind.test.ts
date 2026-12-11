import { expect, it } from 'vitest'
import { toolKindOf } from './tool-kind'

it('maps the tools Hermes Agent registers to their kind', () => {
  expect(toolKindOf('read_file')).toBe('read')
  expect(toolKindOf('vision_analyze')).toBe('read')
  expect(toolKindOf('search_files')).toBe('search')
  expect(toolKindOf('session_search')).toBe('search')
  expect(toolKindOf('patch')).toBe('edit')
  expect(toolKindOf('write_file')).toBe('write')
  expect(toolKindOf('skill_manage')).toBe('write')
  expect(toolKindOf('terminal')).toBe('run')
  expect(toolKindOf('execute_code')).toBe('run')
  expect(toolKindOf('web_search')).toBe('web')
  expect(toolKindOf('browser_exec')).toBe('web')
  expect(toolKindOf('delegate_task')).toBe('delegate')
  expect(toolKindOf('clarify')).toBe('other')
  expect(toolKindOf('kanban_create')).toBe('other')
})

it('falls back to other for a name it does not know', () => {
  expect(toolKindOf('a_tool_from_the_future')).toBe('other')
  expect(toolKindOf('')).toBe('other')
  expect(toolKindOf('constructor')).toBe('other')
  expect(toolKindOf('__proto__')).toBe('other')
})
