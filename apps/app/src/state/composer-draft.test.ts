import { DataError, MAX_DRAFT_CHARS } from '@xolo/data'
import { createTestAppApi } from '@xolo/data/testing'
import type { HostId } from '@xolo/hermes-client/host'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  createComposerDrafts, DRAFT_NOT_SAVED_MESSAGE, DRAFT_TOO_LARGE_MESSAGE
} from './composer-draft'

const HOST = 'host-1' as HostId
const SESSION = 'session-1'

const openDraft = (
  drafts: Parameters<typeof createComposerDrafts>[0],
  hostId: HostId,
  sessionId: string
) => createComposerDrafts(drafts).open(hostId, sessionId)

function fakeDrafts() {
  const values = new Map<string, string>()
  const key = (hostId: HostId, sessionId: string) => `${hostId}/${sessionId}`
  const get = vi.fn(async (hostId: HostId, sessionId: string) => values.get(key(hostId, sessionId)))
  const set = vi.fn(async (hostId: HostId, sessionId: string, text: string) => {
    if (text === '') values.delete(key(hostId, sessionId))
    else values.set(key(hostId, sessionId), text)
  })
  const erase = vi.fn(async (hostId: HostId, sessionId: string) => { values.delete(key(hostId, sessionId)) })
  return { drafts: { get, set, delete: erase }, values, key }
}

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('fills the composer with the saved draft when the session opens', async () => {
  const fake = fakeDrafts()
  fake.values.set(fake.key(HOST, SESSION), 'Saved words')
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  expect(draft.getState().text).toBe('')
  await flush()
  expect(draft.getState().text).toBe('Saved words')
  expect(draft.getState().notice).toBeUndefined()
})

it('keeps text typed before the saved draft answers', async () => {
  const fake = fakeDrafts()
  const loaded = Promise.withResolvers<string | undefined>()
  fake.drafts.get.mockReturnValueOnce(loaded.promise)
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  draft.change('Typed first')
  loaded.resolve('Older words')
  await flush()
  expect(draft.getState().text).toBe('Typed first')
  await vi.advanceTimersByTimeAsync(400)
  expect(fake.drafts.set).toHaveBeenCalledExactlyOnceWith(HOST, SESSION, 'Typed first')
})

it('writes once, 400 ms after the last key', async () => {
  const fake = fakeDrafts()
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('H')
  await vi.advanceTimersByTimeAsync(300)
  draft.change('Hi')
  await vi.advanceTimersByTimeAsync(399)
  expect(fake.drafts.set).not.toHaveBeenCalled()

  await vi.advanceTimersByTimeAsync(1)
  expect(fake.drafts.set).toHaveBeenCalledExactlyOnceWith(HOST, SESSION, 'Hi')
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Hi')

  await vi.advanceTimersByTimeAsync(1_000)
  expect(fake.drafts.set).toHaveBeenCalledTimes(1)
})

it('writes at once on focus loss, background or switching session, cancelling the pause', async () => {
  const fake = fakeDrafts()
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('Blurred')
  draft.flush()
  expect(fake.drafts.set).toHaveBeenLastCalledWith(HOST, SESSION, 'Blurred')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fake.drafts.set).toHaveBeenCalledTimes(1)

  draft.change('Away')
  draft.flush()
  expect(fake.drafts.set).toHaveBeenLastCalledWith(HOST, SESSION, 'Away')
  expect(fake.drafts.set).toHaveBeenCalledTimes(2)

  draft.change('Switched')
  draft.dispose()
  expect(fake.drafts.set).toHaveBeenLastCalledWith(HOST, SESSION, 'Switched')
  expect(fake.drafts.set).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fake.drafts.set).toHaveBeenCalledTimes(3)
})

it('never writes one session’s or host’s draft into another', async () => {
  const fake = fakeDrafts()
  const otherHost = 'host-2' as HostId
  const first = openDraft(fake.drafts, HOST, 'session-1')
  const second = openDraft(fake.drafts, otherHost, 'session-2')
  first.start()
  second.start()
  await flush()

  first.change('First host, first session')
  second.change('Second host, second session')
  first.dispose()
  await vi.advanceTimersByTimeAsync(400)

  expect(fake.values.get(fake.key(HOST, 'session-1'))).toBe('First host, first session')
  expect(fake.values.get(fake.key(otherHost, 'session-2'))).toBe('Second host, second session')
  expect(fake.drafts.set).toHaveBeenCalledWith(HOST, 'session-1', 'First host, first session')
  expect(fake.drafts.set).toHaveBeenCalledWith(otherHost, 'session-2', 'Second host, second session')
  expect(fake.values.size).toBe(2)
})

it('deletes the draft when the host accepts the sent message, and no late pause restores it', async () => {
  const fake = fakeDrafts()
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('Older')
  await vi.advanceTimersByTimeAsync(400)
  draft.change('Sent now')
  expect(draft.beginSend()).toBe('Sent now')
  expect(draft.getState().text).toBe('')
  draft.accepted('Sent now')
  await flush()
  expect(fake.values.has(fake.key(HOST, SESSION))).toBe(false)

  const writes = fake.drafts.set.mock.calls.length
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fake.drafts.set).toHaveBeenCalledTimes(writes)
  expect(fake.values.has(fake.key(HOST, SESSION))).toBe(false)
})

it('deletes a draft sent before its pause ever fired', async () => {
  const fake = fakeDrafts()
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('Quick send')
  expect(draft.beginSend()).toBe('Quick send')
  draft.accepted('Quick send')
  await flush()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fake.drafts.set).not.toHaveBeenCalled()
  expect(fake.values.has(fake.key(HOST, SESSION))).toBe(false)
})

it('keeps the draft when the host refuses the sent message, even before a pause', async () => {
  const fake = fakeDrafts()
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('Refused')
  expect(draft.beginSend()).toBe('Refused')
  draft.refused('Refused')
  await flush()
  expect(draft.getState().text).toBe('Refused')
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Refused')

  draft.dispose()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Refused')
})

it('keeps a draft that had already been saved when the host refuses the message', async () => {
  const fake = fakeDrafts()
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('Saved then refused')
  await vi.advanceTimersByTimeAsync(400)
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Saved then refused')
  expect(draft.beginSend()).toBe('Saved then refused')
  draft.refused('Saved then refused')
  await flush()
  expect(draft.getState().text).toBe('Saved then refused')
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Saved then refused')
})

it('does not bring a sent draft back when its session is reopened while the host decides', async () => {
  const fake = fakeDrafts()
  const drafts = createComposerDrafts(fake.drafts)
  const first = drafts.open(HOST, SESSION)
  first.start()
  await flush()
  first.change('Sent once')
  await vi.advanceTimersByTimeAsync(400)
  expect(first.beginSend()).toBe('Sent once')
  first.dispose()

  const second = drafts.open(HOST, SESSION)
  second.start()
  await flush()
  expect(second.getState().text).toBe('')

  first.accepted('Sent once')
  await flush()
  expect(second.getState().text).toBe('')
  expect(fake.values.has(fake.key(HOST, SESSION))).toBe(false)
  second.dispose()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(second.getState().text).toBe('')
  expect(fake.values.has(fake.key(HOST, SESSION))).toBe(false)
})

it('puts a refused draft back in a session reopened while the host decides', async () => {
  const fake = fakeDrafts()
  const drafts = createComposerDrafts(fake.drafts)
  const first = drafts.open(HOST, SESSION)
  first.start()
  await flush()
  first.change('Refused once')
  expect(first.beginSend()).toBe('Refused once')
  first.dispose()

  const second = drafts.open(HOST, SESSION)
  second.start()
  await flush()
  expect(second.getState().text).toBe('')

  first.refused('Refused once')
  await flush()
  expect(second.getState().text).toBe('Refused once')
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Refused once')
  second.dispose()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Refused once')
})

it('lets the reopened composer keep its newer draft when the host accepts the earlier send', async () => {
  const fake = fakeDrafts()
  const drafts = createComposerDrafts(fake.drafts)
  const first = drafts.open(HOST, SESSION)
  first.start()
  await flush()
  first.change('Sent once')
  await vi.advanceTimersByTimeAsync(400)
  expect(first.beginSend()).toBe('Sent once')
  first.dispose()

  const second = drafts.open(HOST, SESSION)
  second.start()
  await flush()
  second.change('Newer draft')
  await vi.advanceTimersByTimeAsync(400)
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Newer draft')

  first.accepted('Sent once')
  await flush()
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Newer draft')
  expect(second.getState().text).toBe('Newer draft')
  second.dispose()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Newer draft')
})

it('lets the reopened composer keep its newer draft when the host refuses the earlier send', async () => {
  const fake = fakeDrafts()
  const drafts = createComposerDrafts(fake.drafts)
  const first = drafts.open(HOST, SESSION)
  first.start()
  await flush()
  first.change('Never saved')
  expect(first.beginSend()).toBe('Never saved')
  first.dispose()

  const second = drafts.open(HOST, SESSION)
  second.start()
  await flush()
  second.change('Newer draft')
  await vi.advanceTimersByTimeAsync(400)
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Newer draft')

  first.refused('Never saved')
  await flush()
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Newer draft')
  expect(second.getState().text).toBe('Newer draft')
})

it('revives a disposed composer and keeps sharing its session record', async () => {
  const fake = fakeDrafts()
  const drafts = createComposerDrafts(fake.drafts)
  const first = drafts.open(HOST, SESSION)
  first.start()
  await flush()
  first.dispose()
  first.start()

  const second = drafts.open(HOST, SESSION)
  second.start()
  await flush()
  second.change('Shared after revive')
  expect(second.beginSend()).toBe('Shared after revive')
  second.refused('Shared after revive')
  await flush()
  expect(first.getState().text).toBe('Shared after revive')
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Shared after revive')
})

it('does not let a closed sender overwrite a newer draft saved after it left', async () => {
  for (const outcome of ['accepted', 'refused'] as const) {
    const fake = fakeDrafts()
    const drafts = createComposerDrafts(fake.drafts)
    const first = drafts.open(HOST, SESSION)
    first.start()
    await flush()
    first.change('Sent before leaving')
    if (outcome === 'accepted') await vi.advanceTimersByTimeAsync(400)
    expect(first.beginSend()).toBe('Sent before leaving')
    first.dispose()

    const second = drafts.open(HOST, SESSION)
    second.start()
    await flush()
    second.change('Newer then left')
    await vi.advanceTimersByTimeAsync(400)
    second.dispose()
    expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Newer then left')

    if (outcome === 'accepted') first.accepted('Sent before leaving')
    else first.refused('Sent before leaving')
    await flush()
    expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Newer then left')
  }
})

it('keeps newer text typed while a message is in flight', async () => {
  const fake = fakeDrafts()
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('Sent')
  await vi.advanceTimersByTimeAsync(400)
  expect(draft.beginSend()).toBe('Sent')
  draft.change('Next draft')
  draft.accepted('Sent')
  await flush()
  await vi.advanceTimersByTimeAsync(400)
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('Next draft')
})

it('keeps the draft through switching while the host decides, deleting only when it accepts', async () => {
  const fake = fakeDrafts()
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('In flight')
  await vi.advanceTimersByTimeAsync(400)
  expect(draft.beginSend()).toBe('In flight')
  draft.dispose()
  await flush()
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('In flight')

  draft.refused('In flight')
  await flush()
  expect(fake.values.get(fake.key(HOST, SESSION))).toBe('In flight')

  draft.accepted('In flight')
  await flush()
  expect(fake.values.has(fake.key(HOST, SESSION))).toBe(false)
})

it('keeps the text in memory and says once when the store refuses it', async () => {
  const fake = fakeDrafts()
  fake.drafts.set.mockRejectedValue(new DataError('tooLarge'))
  const draft = openDraft(fake.drafts, HOST, SESSION)
  draft.start()
  await flush()

  draft.change('x'.repeat(MAX_DRAFT_CHARS + 1))
  await vi.advanceTimersByTimeAsync(400)
  expect(draft.getState().text).toHaveLength(MAX_DRAFT_CHARS + 1)
  expect(draft.getState().notice).toBe(DRAFT_TOO_LARGE_MESSAGE)

  draft.change('y'.repeat(MAX_DRAFT_CHARS + 1))
  await vi.advanceTimersByTimeAsync(400)
  expect(draft.getState().notice).toBe(DRAFT_TOO_LARGE_MESSAGE)
  expect(fake.drafts.set).toHaveBeenCalledTimes(2)

  // A later write that succeeds clears the message.
  fake.drafts.set.mockResolvedValue(undefined)
  draft.change('Short again')
  await vi.advanceTimersByTimeAsync(400)
  expect(draft.getState().notice).toBeUndefined()
  expect(draft.getState().text).toBe('Short again')
})

it('says the draft is not saved for an unreadable or newer store', async () => {
  for (const kind of ['unreadable', 'newer'] as const) {
    const fake = fakeDrafts()
    fake.drafts.set.mockRejectedValue(new DataError(kind))
    const draft = openDraft(fake.drafts, HOST, SESSION)
    draft.start()
    await flush()
    draft.change('Kept in memory')
    await vi.advanceTimersByTimeAsync(400)
    expect(draft.getState().text).toBe('Kept in memory')
    expect(draft.getState().notice).toBe(DRAFT_NOT_SAVED_MESSAGE)
    draft.dispose()
  }
})

it('shows a real DraftStore refusal once and still sends', async () => {
  const fixture = createTestAppApi()
  const hostId = await fixture.api.hosts.add({
    baseUrl: 'https://hermes.example.test', allowCleartext: false, headers: []
  })
  const tooLarge = openDraft(fixture.api.drafts, hostId, SESSION)
  tooLarge.start()
  await flush()
  tooLarge.change('x'.repeat(MAX_DRAFT_CHARS + 1))
  await vi.advanceTimersByTimeAsync(400)
  await flush()
  expect(tooLarge.getState().notice).toBe(DRAFT_TOO_LARGE_MESSAGE)

  fixture.documents.values.set(`drafts.${hostId}`, '{')
  const unreadable = openDraft(fixture.api.drafts, hostId, 'session-2')
  unreadable.start()
  await flush()
  unreadable.change('Still mine')
  await vi.advanceTimersByTimeAsync(400)
  await flush()
  expect(unreadable.getState().notice).toBe(DRAFT_NOT_SAVED_MESSAGE)
  expect(unreadable.beginSend()).toBe('Still mine')
  expect(unreadable.getState().text).toBe('')
})
