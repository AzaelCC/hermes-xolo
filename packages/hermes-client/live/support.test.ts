import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  check, cleanupSessions, failureMessage, Journal, LiveCheckError, readSettings, recordCalls, resumeSettled, type SentCall, sentCall,
  waitForFreedRing
} from './support'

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

describe('waiting for a freed replay ring', () => {
  it('keeps polling an overflowed ring and stops at the released watermark', async () => {
    vi.useFakeTimers()
    const request = vi.fn()
      .mockResolvedValueOnce({ events: [], latest_seq: 521, replay_epoch: 'epoch-1', truncated: true })
      .mockResolvedValueOnce({ events: [], latest_seq: 0, replay_epoch: 'epoch-2', truncated: true })
    const result = waitForFreedRing({ request }, 'runtime-1', 'epoch-1', 7, Date.now() + 90_000)
    expect(request).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(250)
    await expect(result).resolves.toBeUndefined()
    expect(request.mock.calls).toEqual([
      ['session.events.since', { session_id: 'runtime-1', last_seen: 7, replay_epoch: 'epoch-1' }],
      ['session.events.since', { session_id: 'runtime-1', last_seen: 7, replay_epoch: 'epoch-1' }]
    ])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('fails with fixed text when the ring never frees', async () => {
    vi.useFakeTimers()
    const request = vi.fn().mockResolvedValue({
      events: [], latest_seq: 521, replay_epoch: 'epoch-1', truncated: true
    })
    const result = expect(waitForFreedRing({ request }, 'runtime-1', 'epoch-1', 7, Date.now() + 1_000))
      .rejects.toThrow('The host did not free the orphan’s replay ring before the deadline')
    await vi.advanceTimersByTimeAsync(1_000)
    await result
    expect(request).toHaveBeenCalledTimes(5)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('waiting for a turn to settle', () => {
  it('resumes again after a pause until the turn is no longer running', async () => {
    vi.useFakeTimers()
    const request = vi.fn()
      .mockResolvedValueOnce({ running: true })
      .mockResolvedValueOnce({ running: false, revision: 2 })
    const result = resumeSettled({ request }, 'stored-1', Date.now() + 90_000)
    await vi.advanceTimersByTimeAsync(249)
    expect(request).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(result).resolves.toEqual({ running: false, revision: 2 })
    expect(request.mock.calls).toEqual([
      ['session.resume', { session_id: 'stored-1' }],
      ['session.resume', { session_id: 'stored-1' }]
    ])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives back the still-running snapshot once the deadline passes', async () => {
    vi.useFakeTimers()
    const request = vi.fn().mockResolvedValue({ running: true })
    const result = resumeSettled({ request }, 'stored-1', Date.now() + 1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(result).resolves.toEqual({ running: true })
    expect(request).toHaveBeenCalledTimes(5)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('live session cleanup', () => {
  const running = { session_id: 'runtime-1', running: true, revision: 4, execution_generation: 2 }

  it('attempts every deletion after a failure and names the failed step in fixed text', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('secret-token'))
      .mockResolvedValueOnce({ session_id: 'stored-2', running: false, revision: 7, execution_generation: 3 })
      .mockResolvedValueOnce({ operation: 'delete' })
    await expect(cleanupSessions({ request }, new Set(['stored-1', 'stored-2']))).rejects.toThrow(new LiveCheckError(
      'Could not remove a session: resuming it failed. Check this run’s xolo-live sessions on the host.'
    ))
    expect(request.mock.calls).toEqual([
      ['session.resume', { session_id: 'stored-1' }],
      ['session.resume', { session_id: 'stored-2' }],
      ['session.mutate', {
        session_id: 'stored-2', request_id: expect.any(String), expected_revision: 7,
        expected_generation: 3, operation: 'delete', payload: {}
      }]
    ])
  })

  it('interrupts the running turn by its generation and deletes once it has stopped', async () => {
    vi.useFakeTimers()
    const request = vi.fn()
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce({ ...running, running: false, revision: 5 })
      .mockResolvedValueOnce({ operation: 'delete' })
    const result = cleanupSessions({ request }, new Set(['stored-1']))
    await vi.advanceTimersByTimeAsync(250)
    await result
    expect(request.mock.calls).toEqual([
      ['session.resume', { session_id: 'stored-1' }],
      ['session.interrupt', { session_id: 'runtime-1', execution_generation: 2 }],
      ['session.resume', { session_id: 'stored-1' }],
      ['session.resume', { session_id: 'stored-1' }],
      ['session.mutate', {
        session_id: 'stored-1', request_id: expect.any(String), expected_revision: 5,
        expected_generation: 2, operation: 'delete', payload: {}
      }]
    ])
  })

  it('still deletes when the interrupt is refused but the turn has ended', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(running)
      .mockRejectedValueOnce(new Error('secret-token'))
      .mockResolvedValueOnce({ ...running, running: false })
      .mockResolvedValueOnce({ operation: 'delete' })
    await cleanupSessions({ request }, new Set(['stored-1']))
    expect(request.mock.calls.map(call => call[0]))
      .toEqual(['session.resume', 'session.interrupt', 'session.resume', 'session.mutate'])
  })

  it('names a refused interrupt when the turn keeps running', async () => {
    vi.useFakeTimers()
    const request = vi.fn(async (method: string) => {
      if (method === 'session.interrupt') throw new Error('secret-token')
      return running
    })
    const result = expect(cleanupSessions({ request: request as never }, new Set(['stored-1'])))
      .rejects.toThrow('interrupting its turn failed and it was still running 30 s later')
    await vi.advanceTimersByTimeAsync(30_000)
    await result
    expect(request.mock.calls.map(call => call[0])).not.toContain('session.mutate')
  })

  it('says so, and does not delete, when the turn outlives the interrupt', async () => {
    vi.useFakeTimers()
    const request = vi.fn().mockResolvedValue(running)
    const result = expect(cleanupSessions({ request }, new Set(['stored-1'])))
      .rejects.toThrow('its turn was still running 30 s after the interrupt')
    await vi.advanceTimersByTimeAsync(30_000)
    await result
    expect(request.mock.calls.map(call => call[0])).not.toContain('session.mutate')
  })
})

describe('recording what the client sends', () => {
  it('keeps a call’s method and a hello’s watermark sessions, never other params', () => {
    expect(sentCall(JSON.stringify({ jsonrpc: '2.0', id: 'r1', method: 'session.create', params: { token: 'secret' } })))
      .toEqual({ method: 'session.create' })
    expect(sentCall(JSON.stringify({
      jsonrpc: '2.0', id: 'r2', method: 'client.hello',
      params: { capabilities: { server_requests: true }, watermarks: { s1: 4, s2: 9 }, replay_epoch: 'e' }
    }))).toEqual({ method: 'client.hello', watermarks: ['s1', 's2'] })
    expect(sentCall(JSON.stringify({ jsonrpc: '2.0', id: 'r3', result: {} }))).toBeUndefined()
    expect(sentCall('not json')).toBeUndefined()
    expect(sentCall(new Uint8Array([1]))).toBeUndefined()
  })

  it('records each frame and still sends it', () => {
    const sent: unknown[] = []
    const socket = { send: (data: unknown) => { sent.push(data) } } as unknown as WebSocket
    const calls: SentCall[] = []
    recordCalls(socket, calls)
    const frame = JSON.stringify({ jsonrpc: '2.0', id: 'heartbeat-1', method: 'gateway.ping', params: {} })
    socket.send(frame)
    expect(sent).toEqual([frame])
    expect(calls).toEqual([{ method: 'gateway.ping' }])
  })
})
