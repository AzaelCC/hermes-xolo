import { expect, it } from 'vitest'
import { reasoningTextFromDetails } from './reasoning'

it('reads a plain reasoning string', () => {
  expect(reasoningTextFromDetails('  Let me check the file.  ')).toBe('Let me check the file.')
})

it('parses a JSON string of detail blocks', () => {
  expect(
    reasoningTextFromDetails(
      JSON.stringify([{ type: 'reasoning.text', text: 'First thought' }, { type: 'reasoning.summary', summary: 'Second thought' }])
    )
  ).toBe('First thought\n\nSecond thought')
})

it('reads an array of detail blocks, taking each block’s prose field', () => {
  expect(
    reasoningTextFromDetails([
      { type: 'reasoning.text', text: 'Think' },
      { type: 'reasoning.summary', summary: 'Summary' },
      { type: 'other', content: 'Content' }
    ])
  ).toBe('Think\n\nSummary\n\nContent')
})

it('reads reasoning nested inside a provider carrier, including thinking blocks', () => {
  expect(
    reasoningTextFromDetails([
      {
        type: 'native_assistant',
        messages: [
          {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Nested thought' },
              { type: 'reasoning.summary', summary: 'Nested summary' }
            ]
          }
        ]
      }
    ])
  ).toBe('Nested thought\n\nNested summary')
})

it('skips fields that only replay the provider envelope', () => {
  expect(
    reasoningTextFromDetails({
      type: 'native_assistant',
      signature: 'signed-blob',
      projection: { text: 'Projected text' },
      data: { thinking: 'Opaque data' }
    })
  ).toBe('')
})

it('reads nothing from an encrypted or redacted reasoning kind', () => {
  expect(reasoningTextFromDetails([{ type: 'reasoning.encrypted', data: 'ciphertext' }])).toBe('')
  expect(reasoningTextFromDetails([{ type: 'redacted_thinking', data: 'redacted' }])).toBe('')
})

it('dedupes repeated prose and joins blocks with a blank line', () => {
  expect(
    reasoningTextFromDetails([
      { type: 'reasoning.text', text: 'Same' },
      { type: 'reasoning.summary', summary: 'Same' },
      { type: 'reasoning.text', text: 'Other' }
    ])
  ).toBe('Same\n\nOther')
})

it('yields nothing, without throwing, for a malformed envelope', () => {
  expect(reasoningTextFromDetails('{not json')).toBe('')
  expect(reasoningTextFromDetails('[unterminated')).toBe('')
  expect(reasoningTextFromDetails(undefined)).toBe('')
  expect(reasoningTextFromDetails(42)).toBe('')
  expect(reasoningTextFromDetails([null, 7, { text: 9 }])).toBe('')
})
