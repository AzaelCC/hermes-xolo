import type { ConnectionState } from '@xolo/hermes-client/gateway'
import { expect, it } from 'vitest'
import {
  CONNECTING_DELAY_MS, connectionBar, connectionBarUsesClock, retrySeconds, type ConnectionBarInput
} from './connection-bar'

const HOST = 'Studio Mac'
const NOON = new Date(2026, 11, 12, 12, 0, 0).getTime()

const input = (connection: ConnectionState | undefined, patch: Partial<ConnectionBarInput> = {}): ConnectionBarInput => ({
  hostName: HOST,
  connection,
  retryAt: undefined,
  connectingAt: NOON,
  online: true,
  loaded: true,
  now: NOON,
  ...patch
})

it('hides the bar for open, idle and stopped, even when the platform reports no network', () => {
  for (const connection of [{ kind: 'open' }, { kind: 'idle' }, { kind: 'stopped' }] as const) {
    expect(connectionBar(input(connection))).toBeUndefined()
    expect(connectionBar(input(connection, { online: false }))).toBeUndefined()
  }
  expect(connectionBar(input(undefined))).toBeUndefined()
})

it('shows a first connection only after a second, before the session ever loaded', () => {
  const connecting: ConnectionState = { kind: 'connecting', attempt: 1 }
  expect(connectionBar(input(connecting, { loaded: false, now: NOON + CONNECTING_DELAY_MS - 1 }))).toBeUndefined()
  expect(connectionBar(input(connecting, { loaded: false, now: NOON + CONNECTING_DELAY_MS }))).toEqual({
    kind: 'connecting', tone: 'info', text: `Connecting to ${HOST}…`, announcement: `Connecting to ${HOST}…`
  })
})

it('calls a later attempt, or a connecting after the first load, reconnecting', () => {
  expect(connectionBar(input({ kind: 'connecting', attempt: 2 }, { loaded: false }))).toEqual({
    kind: 'reconnecting', tone: 'warning', text: `Can’t reach ${HOST}. Retrying…`,
    announcement: `Can’t reach ${HOST}. Retrying.`, action: 'retry'
  })
  expect(connectionBar(input({ kind: 'connecting', attempt: 1 }, { loaded: true }))).toEqual({
    kind: 'reconnecting', tone: 'warning', text: `Can’t reach ${HOST}. Retrying…`,
    announcement: `Can’t reach ${HOST}. Retrying.`, action: 'retry'
  })
})

it('counts a waiting retry down each second and offers Retry now', () => {
  const waiting: ConnectionState = { kind: 'waiting', retryInMs: 8_000, last: { kind: 'networkLost', cause: 'test' } }
  expect(connectionBar(input(waiting, { retryAt: NOON + 8_000 }))).toEqual({
    kind: 'reconnecting', tone: 'warning', text: `Can’t reach ${HOST}. Retrying in 8\u00A0s.`,
    announcement: `Can’t reach ${HOST}. Retrying.`, action: 'retry'
  })
  expect(connectionBar(input(waiting, { retryAt: NOON + 8_000, now: NOON + 1_000 }))?.text)
    .toBe(`Can’t reach ${HOST}. Retrying in 7\u00A0s.`)
  expect(connectionBar(input(waiting, { retryAt: NOON + 8_000, now: NOON + 8_001 }))?.text)
    .toBe(`Can’t reach ${HOST}. Retrying in 0\u00A0s.`)
  expect(retrySeconds(NOON + 8_000, NOON + 8_500)).toBe(0)
})

it('says offline while the platform has no network, ahead of sign-in', () => {
  const waiting: ConnectionState = { kind: 'waiting', retryInMs: 8_000, last: { kind: 'networkLost', cause: 'test' } }
  expect(connectionBar(input(waiting, { online: false }))).toEqual({
    kind: 'offline', tone: 'warning', text: 'Offline.', announcement: 'Offline.'
  })
  expect(connectionBar(input({ kind: 'signInRequired' }, { online: false }))).toEqual({
    kind: 'offline', tone: 'warning', text: 'Offline.', announcement: 'Offline.'
  })
  expect(connectionBar(input({ kind: 'signInRequired' }, { online: true }))).toEqual({
    kind: 'signInRequired', tone: 'danger', text: `${HOST} needs you to sign in again.`,
    announcement: `${HOST} needs you to sign in again.`, action: 'signIn'
  })
})

it('treats an unknown network as online', () => {
  expect(connectionBar(input(
    { kind: 'waiting', retryInMs: 1_000, last: { kind: 'tryLater' } }, { online: undefined }
  ))?.kind).toBe('reconnecting')
})

it('ticks the clock only while a countdown or the first-connection delay needs it', () => {
  expect(connectionBarUsesClock(
    { kind: 'waiting', retryInMs: 1, last: { kind: 'tryLater' } }, true
  )).toBe(true)
  expect(connectionBarUsesClock({ kind: 'connecting', attempt: 1 }, false)).toBe(true)
  expect(connectionBarUsesClock({ kind: 'connecting', attempt: 2 }, false)).toBe(false)
  expect(connectionBarUsesClock({ kind: 'connecting', attempt: 1 }, true)).toBe(false)
  expect(connectionBarUsesClock({ kind: 'open' }, false)).toBe(false)
  expect(connectionBarUsesClock(undefined, false)).toBe(false)
})
