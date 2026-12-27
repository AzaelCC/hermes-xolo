import { describe, expect, it } from 'vitest'
import { DataError } from './errors'
import type { HostDraft } from './hosts'
import { MemoryOfflineTranscriptBackend, type OfflineTranscriptBackend } from './offline'
import { createTestAppApi } from './testing'
import { describeOfflineTranscriptBackendContract, offlineCopy } from './testing/offline-contract'

describeOfflineTranscriptBackendContract('OfflineTranscriptStore over the in-memory backend', {
  createBackend: () => new MemoryOfflineTranscriptBackend()
})

async function kindOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(DataError)
  return (error as DataError).kind
}

describe('put racing HostRepository.remove', () => {
  it('discards the staged copy and leaves nothing behind', async () => {
    const inner = new MemoryOfflineTranscriptBackend()
    let releaseWrite = () => {}
    let writeStarted = () => {}
    const started = new Promise<void>(resolve => { writeStarted = resolve })
    const gate = new Promise<void>(resolve => { releaseWrite = resolve })
    let commits = 0
    const backend: OfflineTranscriptBackend = {
      read: (hostId, sessionId) => inner.read(hostId, sessionId),
      async write(write) {
        writeStarted()
        await gate
        await inner.write(write)
      },
      async commit(hostId, sessionId) {
        commits += 1
        await inner.commit(hostId, sessionId)
      },
      delete: (hostId, sessionId) => inner.delete(hostId, sessionId),
      list: () => inner.list()
    }
    const fixture = createTestAppApi({ offline: backend })
    const draft: HostDraft = { baseUrl: 'https://hermes.example', allowCleartext: false, headers: [] }
    const hostId = await fixture.api.hosts.add(draft)

    const put = fixture.api.offline.put(offlineCopy({ hostId, sessionId: 'racing' }))
    await started
    await fixture.api.hosts.remove(hostId)
    releaseWrite()

    expect(await kindOf(put)).toBe('unknownHost')
    expect(commits).toBe(0)
    expect(await inner.list()).toEqual([])
    expect(await inner.read(hostId, 'racing')).toBeNull()
    // No staged copy was left either; committing it would fail.
    await expect(inner.commit(hostId, 'racing')).rejects.toThrow()
  })
})
