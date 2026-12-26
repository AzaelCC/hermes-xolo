import { expect, it } from 'vitest'
import { readSessionList, sessionRowFrom, UNTITLED } from './session-row'

it('reads a `session.list` row, in milliseconds, with its last reply as the preview', () => {
  expect(sessionRowFrom({
    id: 'a', session_id: 'run', title: 'Titled', preview: 'First message', last_reply: 'Last reply',
    started_at: 1_700_000_000, last_active_at: 1_700_000_010, message_count: 4
  })).toEqual({
    sessionId: 'a', title: 'Titled', untitled: false, preview: 'Last reply',
    lastActiveAt: 1_700_000_010_000, messageCount: 4, archived: false
  })
})

it('reads an `/api/sessions` row', () => {
  expect(sessionRowFrom({
    id: 'b', title: 'Old', preview: 'Hello', started_at: 1_700_000_000, last_active: 1_700_000_020,
    message_count: 2, archived: true
  })).toEqual({
    sessionId: 'b', title: 'Old', untitled: false, preview: 'Hello',
    lastActiveAt: 1_700_000_020_000, messageCount: 2, archived: true
  })
})

it('titles an untitled row from the first line of its first message, cut at 80 characters', () => {
  const long = `${'x'.repeat(79)}😀 and more`
  expect(sessionRowFrom({ id: 'c', title: null, preview: '\n Check the job\nplease', last_reply: 'Done' }))
    .toMatchObject({ title: 'Check the job', untitled: true, preview: 'Done' })
  expect(sessionRowFrom({ id: 'c', title: ' ', preview: long }))
    .toMatchObject({ title: `${'x'.repeat(79)}😀`, untitled: true })
  expect(sessionRowFrom({ id: 'c', title: '', preview: null }))
    .toMatchObject({ title: UNTITLED, untitled: true, lastActiveAt: 0, messageCount: 0 })
})

it('skips a row without an id and anything that is not a row', () => {
  expect(sessionRowFrom({ title: 'no id' })).toBeUndefined()
  expect(sessionRowFrom({ id: '' })).toBeUndefined()
  expect(readSessionList({ sessions: [{ id: 'a', started_at: 1_700_000_000_123 }, { title: 'x' }, 'junk', null] })
    .map(row => [row.sessionId, row.lastActiveAt])).toEqual([['a', 1_700_000_000_123]])
  expect(readSessionList(null)).toEqual([])
})
