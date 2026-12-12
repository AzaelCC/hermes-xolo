import { expect, it } from 'vitest'
import { readSessionAnswer } from './answer'

it('reads a session answer: its ids, title, prompts and rows', () => {
  expect(readSessionAnswer({
    session_id: 'run',
    stored_session_id: 'stored',
    running: true,
    last_sequence: 4,
    info: { title: 'T' },
    prompts: [{ kind: 'approval' }],
    messages: [
      { role: 'user', text: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'system', text: 'hidden' },
      null
    ]
  })).toEqual({
    runtimeId: 'run',
    storedId: 'stored',
    title: 'T',
    prompts: [{ kind: 'approval' }],
    snapshot: {
      rows: [
        { role: 'user', text: 'Hi' },
        { role: 'assistant', content: 'Hello' },
        { role: 'system', text: 'hidden' }
      ],
      running: true,
      lastSequence: 4
    }
  })
})

it('is undefined without the ids or a transcript to rebuild from', () => {
  expect(readSessionAnswer({ session_id: 'run' })).toBeUndefined()
  expect(readSessionAnswer({ session_id: 'run', stored_session_id: 'stored' })).toBeUndefined()
  expect(readSessionAnswer('junk')).toBeUndefined()
})
