import { act, render, screen } from '@testing-library/react-native'
import { Text } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { formatAge, isToday, useNow } from './session-age'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOON = new Date(2026, 11, 11, 12, 0, 0).getTime()

afterEach(() => { vi.useRealTimers() })

it.each([
  [0, 'now'],
  [MINUTE - 1, 'now'],
  [MINUTE, '1 min'],
  [HOUR - 1, '59 min'],
  [HOUR, '1 h'],
  [24 * HOUR - 1, '23 h'],
  [24 * HOUR, '1 d'],
  [13 * 24 * HOUR, '13 d'],
  [14 * 24 * HOUR, '2 w'],
  [60 * 24 * HOUR, '8 w'],
  [61 * 24 * HOUR, '2 mo'],
  [92 * 24 * HOUR, '3 mo'],
  [364 * 24 * HOUR, '11 mo'],
  [365 * 24 * HOUR, '1 y'],
  [800 * 24 * HOUR, '2 y'],
  [-5 * MINUTE, 'now']
])('calls a session active %i ms ago "%s"', (elapsed, age) => {
  expect(formatAge(NOON - elapsed, NOON)).toBe(age)
})

it('says nothing about a session the host gave no time for', () => {
  expect(formatAge(0, NOON)).toBe('')
  expect(isToday(0, NOON)).toBe(false)
})

it('counts today from the device’s midnight', () => {
  const midnight = new Date(2026, 11, 11).getTime()
  expect(isToday(midnight, NOON)).toBe(true)
  expect(isToday(midnight - 1, NOON)).toBe(false)
  expect(isToday(NOON + MINUTE, NOON)).toBe(true)
})

it('moves on every minute while mounted', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(NOON)
  function Age() {
    return <Text>{formatAge(NOON, useNow())}</Text>
  }
  const view = await render(<Age />)
  expect(screen.getByText('now')).toBeOnTheScreen()

  await act(() => { vi.advanceTimersByTime(MINUTE) })
  expect(screen.getByText('1 min')).toBeOnTheScreen()
  await view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})
