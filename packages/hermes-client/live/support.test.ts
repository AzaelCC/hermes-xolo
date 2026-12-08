import { afterEach, describe, expect, it, vi } from 'vitest'
import { check, cleanupSessions, failureMessage, Journal, LiveCheckError, readSettings } from './support'

afterEach(() => vi.useRealTimers())

it('keeps fixed local diagnostics while dropping arbitrary upstream messages', () => {
  let caught: unknown
  try { check(false, 'Use the gateway private listener.') } catch (error) { caught = error }
  expect(caught).toBeInstanceOf(LiveCheckError)
  expect(failureMessage('ticket fallback', caught)).toContain('Use the gateway private listener.')
  const upstream = new Error('secret-token in ws://host/api/ws?token=secret-token')
  expect(upstream).not.toBeInstanceOf(LiveCheckError)
  for (const error of [upstream, 'secret-token', { message: 'secret-token' }]) {
    expect(failureMessage('ticket fallback', error)).toBe(
      'Live check failed during ticket fallback. See docs/LIVE_TESTS.md.'
    )
  }
})

describe('live suite configuration', () => {
  it('requires both opt-in variables without echoing either value', () => {
    for (const env of [{}, { XOLO_LIVE_URL: 'private-host' }, { XOLO_LIVE_TOKEN: 'private-token' }]) {
      expect(() => readSettings(env)).toThrow('Set XOLO_LIVE_URL and XOLO_LIVE_TOKEN')
    }
    expect(() => readSettings({ XOLO_LIVE_URL: 'secret-url', XOLO_LIVE_TOKEN: 'secret-token' }))
      .toThrow('XOLO_LIVE_URL must be an HTTP(S) host URL.')
  })

  it('rejects credentials and invalid grace windows and defaults to the gateway’s 300 seconds', () => {
    const env = { XOLO_LIVE_URL: 'http://127.0.0.1:9119', XOLO_LIVE_TOKEN: 'test-token' }
    expect(readSettings(env).graceMs).toBe(300_000)
    expect(readSettings(env).token.toString()).toBe('Secret(***)')
    for (const value of ['0', '-1', 'NaN', 'Infinity', '300001']) {
      expect(() => readSettings({ ...env, XOLO_LIVE_ORPHAN_GRACE_MS: value })).toThrow('XOLO_LIVE_ORPHAN_GRACE_MS')
    }
    expect(() => readSettings({ ...env, XOLO_LIVE_URL: 'http://user:password@localhost' })).toThrow('without credentials')
  })
})

describe('live observations', () => {
  it('sees fast answers and waits for a new observation when given a cursor', async () => {
    vi.useFakeTimers()
    const journal = new Journal<number>()
    journal.push(1)
    await expect(journal.waitFor(value => value === 1)).resolves.toBe(1)
    const next = journal.waitFor(value => value === 1, journal.entries.length)
    journal.push(2)
    journal.push(1)
    await expect(next).resolves.toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('times out and removes its deadline', async () => {
    vi.useFakeTimers()
    const journal = new Journal<number>()
    const result = expect(journal.waitFor(() => true, 0, 100)).rejects.toThrow('before the deadline')
    await vi.advanceTimersByTimeAsync(100)
    await result
    journal.push(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

it('attempts every deletion after a failure and reports only a fixed message', async () => {
  const request = vi.fn()
    .mockRejectedValueOnce(new Error('secret-token'))
    .mockResolvedValueOnce({ session_id: 'stored-2', running: false, revision: 7, execution_generation: 3 })
    .mockResolvedValueOnce({ operation: 'delete' })
  await expect(cleanupSessions({ request }, new Set(['stored-1', 'stored-2'])))
    .rejects.toThrow('Live session cleanup failed; check this run’s sessions on the host.')
  expect(request.mock.calls).toEqual([
    ['session.resume', { session_id: 'stored-1' }],
    ['session.resume', { session_id: 'stored-2' }],
    ['session.mutate', {
      session_id: 'stored-2', request_id: expect.any(String), expected_revision: 7,
      expected_generation: 3, operation: 'delete', payload: {}
    }]
  ])
})
