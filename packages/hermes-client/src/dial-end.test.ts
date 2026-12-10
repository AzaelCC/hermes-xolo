import { describe, expect, it } from 'vitest'
import { type DialEnd, type HostFailure, closeEnd, hostFailure, isRefusedHandshake } from './dial-end'
import { HermesError, type HermesErrorDetail } from './errors'

describe('closeEnd', () => {
  it.each<[number, DialEnd]>([
    [4401, { kind: 'upgradeRefused' }],
    [4403, { kind: 'upgradeRefused' }],
    [4408, { kind: 'upgradeRefused' }],
    [4404, { kind: 'unavailable' }],
    [1001, { kind: 'tryLater' }],
    [1012, { kind: 'tryLater' }],
    [1013, { kind: 'tryLater' }],
    [4513, { kind: 'tryLater' }],
    [4514, { kind: 'tryLater' }],
    [1000, { kind: 'networkLost', cause: 'closed with code 1000' }],
    [4400, { kind: 'networkLost', cause: 'closed with code 4400' }]
  ])('close %i', (code, end) => {
    expect(closeEnd(code)).toEqual(end)
  })
})

describe('isRefusedHandshake', () => {
  it.each([
    "Expected HTTP 101 response but was '403 Forbidden'",
    "Expected HTTP 101 response but was '401 Unauthorized'",
    'Received bad response code from server 403.'
  ])('refused: %s', text => {
    expect(isRefusedHandshake(text)).toBe(true)
  })

  it.each([
    undefined,
    '',
    "Expected HTTP 101 response but was '502 Bad Gateway'",
    'Failed to connect to host.example/10.0.0.4:4403',
    'Software caused connection abort'
  ])('not refused: %s', text => {
    expect(isRefusedHandshake(text)).toBe(false)
  })
})

describe('hostFailure', () => {
  it.each<[HermesErrorDetail, HostFailure]>([
    [{ kind: 'sessionExpired' }, { kind: 'signInRequired' }],
    [{ kind: 'signInFailed' }, { kind: 'signInRequired' }],
    [{ kind: 'unauthorized' }, { kind: 'ticketRefused' }],
    [{ kind: 'unexpected', status: 401 }, { kind: 'ticketRefused' }],
    [{ kind: 'unexpected', status: 403 }, { kind: 'ticketRefused' }],
    [{ kind: 'unexpected', status: 409 }, { kind: 'tryLater' }],
    [{ kind: 'server', status: 500 }, { kind: 'tryLater' }],
    [{ kind: 'rateLimited', retryAfterMs: 1000 }, { kind: 'tryLater' }],
    [{ kind: 'malformed', detail: 'invalid gateway ticket response' }, { kind: 'tryLater' }],
    [{ kind: 'unreachable', cause: 'offline' }, { kind: 'networkLost', cause: 'offline' }],
    [{ kind: 'tls', cause: 'certificate expired' }, { kind: 'networkLost', cause: 'certificate expired' }],
    [{ kind: 'cleartextRefused' }, { kind: 'unavailable' }]
  ])('%j', (detail, failure) => {
    expect(hostFailure(new HermesError(detail))).toEqual(failure)
  })

  it('anything else is networkLost, with a cause of our own', () => {
    expect(hostFailure(new Error('wss://host/api/ws?token=secret'))).toEqual({
      kind: 'networkLost', cause: 'the host API call failed'
    })
  })
})
