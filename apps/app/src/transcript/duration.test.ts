import { expect, it } from 'vitest'
import { formatDuration } from './duration'

it('writes seconds, and minutes with them', () => {
  expect([0, 12.9, 63, 3599].map(formatDuration)).toEqual(['0 s', '12 s', '1 m 3 s', '59 m 59 s'])
})
