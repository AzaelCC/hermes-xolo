import { expect, it } from 'vitest'
import { applyDelta, readCompletion, readSnapshot, streamText, type Stream } from './transcript'

const empty: Stream = { itemId: 'reply', segments: [] }
const apply = (...payloads: unknown[]) => streamText(payloads.reduce<Stream>(applyDelta, empty))

it('applies chunks in order, once, and trims an overlap', () => {
  expect(apply({ text: 'Hel', offset: 0 }, { text: 'lo', offset: 3 })).toBe('Hello')
  expect(apply({ text: 'Hel', offset: 0 }, { text: 'Hel', offset: 0 }, { text: 'lo', offset: 3 })).toBe('Hello')
  expect(apply({ text: 'Hel', offset: 0 }, { text: 'ello', offset: 1 })).toBe('Hello')
  // Without stamps, chunks are appended.
  expect(apply({ text: 'a' }, { text: 'b' })).toBe('ab')
})

it('keeps segments apart and ignores empty, null and earlier-segment chunks', () => {
  expect(apply(
    { text: 'First. ', segment: 0, offset: 0 },
    { text: 'Second.', segment: 1, offset: 0 },
    { text: 'First. ', segment: 0, offset: 0 },
    { text: null, segment: 1 },
    { text: '', segment: 1, offset: 7 },
    'junk'
  )).toBe('First. Second.')
})

it('appends a chunk past a gap for message.complete to correct', () => {
  expect(apply({ text: 'One', offset: 0 }, { text: 'three', offset: 9 })).toBe('Onethree')
})

it('reads a snapshot, skipping rows without text', () => {
  expect(readSnapshot({
    session_id: 'run', stored_session_id: 'stored', running: true, last_sequence: 4,
    info: { title: 'T' },
    prompts: [{ kind: 'approval' }],
    messages: [
      { role: 'user', text: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'assistant', content: [{ type: 'image' }, { type: 'text', text: 'Parts' }] },
      { role: 'assistant', content: null, tool_calls: [{}] },
      { role: 'system', text: 'hidden' },
      null
    ]
  })).toEqual({
    runtimeId: 'run', storedId: 'stored', title: 'T', running: true, lastSequence: 4,
    prompts: [{ kind: 'approval' }],
    messages: [
      { role: 'user', text: 'Hi' },
      { role: 'assistant', text: 'Hello' },
      { role: 'assistant', text: 'Parts' }
    ]
  })
  expect(readSnapshot({ session_id: 'run' })).toBeUndefined()
  expect(readSnapshot('junk')).toBeUndefined()
})

it('reads a completion', () => {
  expect(readCompletion({ text: 'Done', status: 'complete' })).toEqual({ text: 'Done', failed: false })
  expect(readCompletion({ status: 'error' })).toEqual({ text: undefined, failed: true })
  expect(readCompletion({ text: 'x', error: 'boom' })).toEqual({ text: 'x', failed: true })
  expect(readCompletion(undefined)).toEqual({ failed: false })
})
