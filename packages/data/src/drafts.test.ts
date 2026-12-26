import { describe, expect, it, vi } from 'vitest'
import { decodeDocument } from './schema'
import { draftKey } from './drafts'
import { DataError } from './errors'
import type { HostDraft } from './hosts'
import {
  draftsSchema,
  MAX_DRAFT_BYTES_PER_HOST,
  MAX_DRAFT_BYTES_TOTAL,
  MAX_DRAFT_CHARS,
  type DraftsDocument
} from './model'
import { authSecretKey } from './secrets'
import { createTestAppApi } from './testing'

const hostDraft = (baseUrl: string): HostDraft => ({ baseUrl, allowCleartext: false, headers: [] })

async function kindOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(DataError)
  return (error as DataError).kind
}

function jsonBytes(raw: string): number {
  return new TextEncoder().encode(raw).length
}

function draftsBytes(fixture: ReturnType<typeof createTestAppApi>): number {
  let total = 0
  for (const [key, raw] of fixture.documents.values) {
    if (key.startsWith('drafts.')) total += jsonBytes(raw)
  }
  return total
}

/** A draft whose JSON escaping makes it close to 100,000 bytes while under the character cap. */
const WIDE = '"'.repeat(MAX_DRAFT_CHARS)

async function addHost(fixture: ReturnType<typeof createTestAppApi>, baseUrl = 'https://hermes.example') {
  return fixture.api.hosts.add(hostDraft(baseUrl))
}

describe('DraftStore', () => {
  it('stores, updates and deletes a draft per session and host', async () => {
    let now = 1_000
    const fixture = createTestAppApi({ now: () => now })
    const one = await addHost(fixture)
    const two = await addHost(fixture, 'https://other.example')

    expect(await fixture.api.drafts.get(one, 's-1')).toBeUndefined()
    await fixture.api.drafts.set(one, 's-1', 'first')
    now = 2_000
    await fixture.api.drafts.set(one, 's-1', 'edited')
    await fixture.api.drafts.set(one, 's-2', 'second')
    await fixture.api.drafts.set(two, 's-1', 'other host')

    expect(await fixture.api.drafts.get(one, 's-1')).toBe('edited')
    expect(await fixture.api.drafts.get(one, 's-2')).toBe('second')
    expect(await fixture.api.drafts.get(two, 's-1')).toBe('other host')
    const stored = JSON.parse(fixture.documents.values.get(draftKey(one)) ?? '{}') as DraftsDocument
    expect(stored).toEqual({
      schema: 1,
      drafts: { 's-1': { text: 'edited', updatedAt: 2_000 }, 's-2': { text: 'second', updatedAt: 2_000 } }
    })
    expect(await fixture.documents.get(draftKey(one))).toEqual({ kind: 'ok', value: stored })

    await fixture.api.drafts.delete(one, 's-1')
    expect(await fixture.api.drafts.get(one, 's-1')).toBeUndefined()
    expect(await fixture.api.drafts.get(one, 's-2')).toBe('second')

    await fixture.api.drafts.set(one, 's-2', '')
    expect(await fixture.api.drafts.get(one, 's-2')).toBeUndefined()
    expect(fixture.documents.values.has(draftKey(one))).toBe(false)
    expect(await fixture.api.drafts.get(two, 's-1')).toBe('other host')
  })

  it('keeps session ids such as __proto__ as ordinary draft keys', async () => {
    const fixture = createTestAppApi()
    const id = await addHost(fixture)
    await fixture.api.drafts.set(id, '__proto__', 'kept')
    expect(await fixture.api.drafts.get(id, '__proto__')).toBe('kept')
    expect(await fixture.api.drafts.get(id, 'toString')).toBeUndefined()
    expect(Object.getPrototypeOf(JSON.parse(fixture.documents.values.get(draftKey(id)) ?? '{}').drafts))
      .toBe(Object.prototype)
  })

  it('rejects an unknown host and a session id outside 1–256 characters', async () => {
    const fixture = createTestAppApi()
    const id = await addHost(fixture)
    expect(await kindOf(fixture.api.drafts.get('missing', 's-1'))).toBe('unknownHost')
    expect(await kindOf(fixture.api.drafts.set('missing', 's-1', 'text'))).toBe('unknownHost')
    expect(await kindOf(fixture.api.drafts.delete('missing', 's-1'))).toBe('unknownHost')
    for (const sessionId of ['', 's'.repeat(257)]) {
      expect(await kindOf(fixture.api.drafts.get(id, sessionId))).toBe('invalidDocument')
      expect(await kindOf(fixture.api.drafts.set(id, sessionId, 'text'))).toBe('invalidDocument')
      expect(await kindOf(fixture.api.drafts.delete(id, sessionId))).toBe('invalidDocument')
    }
  })

  it(`accepts ${MAX_DRAFT_CHARS} characters and rejects one more with tooLarge and its message`, async () => {
    const fixture = createTestAppApi()
    const id = await addHost(fixture)
    const longest = 'a'.repeat(MAX_DRAFT_CHARS)
    await fixture.api.drafts.set(id, 's-1', longest)
    expect(await fixture.api.drafts.get(id, 's-1')).toBe(longest)

    const error = await fixture.api.drafts.set(id, 's-1', `${longest}a`).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(DataError)
    expect(error).toMatchObject({
      kind: 'tooLarge',
      message: 'This draft is too long to keep on the device.'
    })
    expect(await fixture.api.drafts.get(id, 's-1')).toBe(longest)
  })

  it('evicts the oldest drafts in a host past 512 KiB, never the one being written', async () => {
    let now = 1_000
    const fixture = createTestAppApi({ now: () => now })
    const id = await addHost(fixture)
    for (let n = 0; n < 10; n += 1) {
      now = 1_000 + n
      await fixture.api.drafts.set(id, `s-${n}`, 'a'.repeat(MAX_DRAFT_CHARS))
    }
    expect(jsonBytes(fixture.documents.values.get(draftKey(id)) ?? '')).toBeLessThanOrEqual(MAX_DRAFT_BYTES_PER_HOST)

    // Backdated on purpose: written now, it has the oldest timestamp and must still survive.
    now = 1
    await fixture.api.drafts.set(id, 'target', 'a'.repeat(MAX_DRAFT_CHARS))

    expect(await fixture.api.drafts.get(id, 'target')).toBe('a'.repeat(MAX_DRAFT_CHARS))
    expect(await fixture.api.drafts.get(id, 's-0')).toBeUndefined()
    expect(await fixture.api.drafts.get(id, 's-1')).toBe('a'.repeat(MAX_DRAFT_CHARS))
    expect(jsonBytes(fixture.documents.values.get(draftKey(id)) ?? '')).toBeLessThanOrEqual(MAX_DRAFT_BYTES_PER_HOST)
  })

  it('does not read other hosts’ draft documents when at most four can exist', async () => {
    const fixture = createTestAppApi()
    const target = await addHost(fixture, 'https://target.example')
    const others = [
      await addHost(fixture, 'https://other-1.example'),
      await addHost(fixture, 'https://other-2.example'),
      await addHost(fixture, 'https://other-3.example')
    ]
    for (const [index, host] of others.entries()) await fixture.api.drafts.set(host, 's-1', `old ${index}`)
    const otherKeys = new Set(others.map(draftKey))
    const get = vi.spyOn(fixture.documents, 'get')

    await fixture.api.drafts.set(target, 's-1', 'new')

    expect(get.mock.calls.filter(([key]) => otherKeys.has(key))).toEqual([])
    expect(await fixture.api.drafts.get(target, 's-1')).toBe('new')
  })

  it('evicts the oldest drafts across all hosts past 2 MiB, never the one being written', async () => {
    let now = 0
    const fixture = createTestAppApi({ now: () => now })
    const h0 = await addHost(fixture, 'https://h0.example')
    const h1 = await addHost(fixture, 'https://h1.example')
    const h2 = await addHost(fixture, 'https://h2.example')
    const h3 = await addHost(fixture, 'https://h3.example')
    const h4 = await addHost(fixture, 'https://h4.example')
    const h5 = await addHost(fixture, 'https://h5.example')

    // h1 has one old draft; h2..h5 have four each; h0 will take four plus the new target.
    now = 1
    await fixture.api.drafts.set(h1, 's-0', WIDE)
    for (const host of [h2, h3, h4, h5]) {
      for (let n = 0; n < 4; n += 1) {
        now += 1
        await fixture.api.drafts.set(host, `s-${n}`, WIDE)
      }
    }
    for (let n = 0; n < 4; n += 1) {
      now += 1
      await fixture.api.drafts.set(h0, `s-${n}`, WIDE)
    }
    expect(draftsBytes(fixture)).toBeLessThanOrEqual(MAX_DRAFT_BYTES_TOTAL)

    // Backdated: the new draft is oldest in all, and must not be evicted.
    now = 0
    await fixture.api.drafts.set(h0, 'target', WIDE)

    expect(await fixture.api.drafts.get(h0, 'target')).toBe(WIDE)
    // The oldest remaining drafts, from other hosts, went first; one whole host document went.
    expect(fixture.documents.values.has(draftKey(h1))).toBe(false)
    expect(await fixture.api.drafts.get(h2, 's-0')).toBeUndefined()
    expect(await fixture.api.drafts.get(h2, 's-1')).toBe(WIDE)
    expect(await fixture.api.drafts.get(h0, 's-0')).toBe(WIDE)
    expect(draftsBytes(fixture)).toBeLessThanOrEqual(MAX_DRAFT_BYTES_TOTAL)
    for (const host of [h0, h2, h3, h4, h5]) {
      expect(jsonBytes(fixture.documents.values.get(draftKey(host)) ?? '')).toBeLessThanOrEqual(MAX_DRAFT_BYTES_PER_HOST)
    }
  })

  it('refuses a draft write queued behind its host removal and leaves no document', async () => {
    const fixture = createTestAppApi()
    const id = await addHost(fixture)
    let release = () => {}
    let started = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const reached = new Promise<void>(resolve => { started = resolve })
    const deleteSecret = fixture.store.delete.bind(fixture.store)
    vi.spyOn(fixture.store, 'delete').mockImplementation(async key => {
      if (key === authSecretKey(id)) {
        started()
        await gate
      }
      await deleteSecret(key)
    })

    const removed = fixture.api.hosts.remove(id)
    await reached
    const written = fixture.api.drafts.set(id, 's-1', 'written during removal')
    release()
    await removed

    expect(await kindOf(written)).toBe('unknownHost')
    expect(fixture.documents.values.has(draftKey(id))).toBe(false)
    expect(await kindOf(fixture.api.drafts.get(id, 's-1'))).toBe('unknownHost')
  })

  it.each([
    ['unreadable', '{', 'unreadable'],
    ['newer', JSON.stringify({ schema: 2, drafts: {} }), 'newer']
  ])('never writes over an %s drafts document', async (_name, raw, kind) => {
    const fixture = createTestAppApi()
    const id = await addHost(fixture)
    const other = await addHost(fixture, 'https://other.example')
    fixture.documents.values.set(draftKey(id), raw)

    expect(await fixture.api.drafts.get(id, 's-1')).toBeUndefined()
    expect(await kindOf(fixture.api.drafts.set(id, 's-1', 'text'))).toBe(kind)
    expect(await kindOf(fixture.api.drafts.set(id, 's-1', ''))).toBe(kind)
    expect(await kindOf(fixture.api.drafts.delete(id, 's-1'))).toBe(kind)
    expect(fixture.documents.values.get(draftKey(id))).toBe(raw)

    // Another host's broken document does not block this host or get touched by its writes.
    await fixture.api.drafts.set(other, 's-1', 'fine')
    expect(await fixture.api.drafts.get(other, 's-1')).toBe('fine')
    expect(fixture.documents.values.get(draftKey(id))).toBe(raw)
  })

  it('treats a drafts document with invalid entries as unreadable', async () => {
    const fixture = createTestAppApi()
    const id = await addHost(fixture)
    const raw = JSON.stringify({ schema: 1, drafts: { 's-1': { text: 7, updatedAt: 1 } } })
    fixture.documents.values.set(draftKey(id), raw)
    expect(await fixture.api.drafts.get(id, 's-1')).toBeUndefined()
    expect(await kindOf(fixture.api.drafts.set(id, 's-1', 'text'))).toBe('unreadable')
    expect(fixture.documents.values.get(draftKey(id))).toBe(raw)
    expect(decodeDocument(raw, draftsSchema)).toEqual({ kind: 'unreadable' })
  })
})
