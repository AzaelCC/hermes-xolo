import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDesktopDocumentStore } from './document-store'
import { createDesktopSecretStore, type AsyncSafeStorage } from './secret-store'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

let directory: string
beforeEach(async () => { directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xolo-desktop-')) })
afterEach(async () => { await fs.rm(directory, { recursive: true, force: true }) })

const install = { schema: 1, installId: 'installation', createdAt: 1 }
const hosts = { schema: 1, hosts: [] }

function fakeEncryption() {
  return {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    getSelectedStorageBackend: vi.fn<AsyncSafeStorage['getSelectedStorageBackend']>(() => 'gnome_libsecret'),
    encryptStringAsync: vi.fn<AsyncSafeStorage['encryptStringAsync']>(async (value: string) => Buffer.from(`encrypted:${value}`)),
    decryptStringAsync: vi.fn<AsyncSafeStorage['decryptStringAsync']>(async (value: Buffer) => {
      const text = value.toString()
      if (!text.startsWith('encrypted:')) throw new Error('Lost key')
      return { result: text.slice('encrypted:'.length), shouldReEncrypt: false }
    })
  }
}

describe('desktop documents', () => {
  it('persists documents, lists prefixes and deletes without losing other keys', async () => {
    const store = createDesktopDocumentStore(directory)
    expect(await store.get('install')).toEqual({ kind: 'absent' })
    await store.set('install', install)
    await store.set('hosts', hosts)
    await store.set('sessions.host', { schema: 2, fetchedAt: 1, sessions: [], archived: [] })
    const restarted = createDesktopDocumentStore(directory)
    expect(await restarted.get('install')).toEqual({ kind: 'ok', value: install })
    expect(await restarted.keys('sessions.')).toEqual(['sessions.host'])
    expect(await restarted.keys('')).toEqual(['hosts', 'install', 'sessions.host'])
    await restarted.delete('hosts')
    await restarted.delete('absent')
    expect(await restarted.get('hosts')).toEqual({ kind: 'absent' })
    expect(await restarted.get('install')).toEqual({ kind: 'ok', value: install })
    expect(await fs.readdir(directory)).toEqual(['data.json'])
  })

  it('leaves the old file intact when a temporary write is interrupted', async () => {
    await createDesktopDocumentStore(directory).set('install', install)
    const original = await fs.readFile(path.join(directory, 'data.json'), 'utf8')
    const broken = createDesktopDocumentStore(directory, {
      ...fs,
      writeFile: async (file, data, options) => {
        await fs.writeFile(file, String(data).slice(0, 10), options)
        throw new Error('Interrupted')
      }
    })
    await expect(broken.set('install', { ...install, createdAt: 2 })).rejects.toMatchObject({ kind: 'storage' })
    expect(await fs.readFile(path.join(directory, 'data.json'), 'utf8')).toBe(original)
    expect(await fs.readdir(directory)).toEqual(['data.json'])
  })

  it('does not publish a new file until rename and recovers its queue after a failed rename', async () => {
    await createDesktopDocumentStore(directory).set('install', install)
    const renamed = vi.fn<typeof fs.rename>()
    renamed.mockImplementationOnce(async (from, to) => {
      expect(await createDesktopDocumentStore(directory).get('install')).toEqual({ kind: 'ok', value: install })
      expect(await fs.readFile(from, 'utf8')).toContain('hosts')
      await fs.rename(from, to)
    }).mockRejectedValueOnce(new Error('Rename failed')).mockImplementation(fs.rename)
    const store = createDesktopDocumentStore(directory, { ...fs, rename: renamed })
    await store.set('hosts', hosts)
    await expect(store.delete('install')).rejects.toMatchObject({ kind: 'storage' })
    await store.set('sessions.host', { schema: 2, fetchedAt: 1, sessions: [], archived: [] })
    expect(await store.keys('')).toEqual(['hosts', 'install', 'sessions.host'])
  })

  it('serialises simultaneous read-modify-writes to the one file', async () => {
    let active = 0
    let maximum = 0
    const writeFile: typeof fs.writeFile = async (...args) => {
      active += 1
      maximum = Math.max(maximum, active)
      await fs.writeFile(...args)
      active -= 1
    }
    const store = createDesktopDocumentStore(directory, { ...fs, writeFile })
    await Promise.all([
      store.set('install', install),
      store.set('hosts', hosts),
      ...Array.from({ length: 12 }, (_, index) => store.set(`sessions.${index}`, { schema: 2, fetchedAt: index, sessions: [], archived: [] }))
    ])
    expect(maximum).toBe(1)
    expect(await store.keys('')).toHaveLength(14)
  })

  it.each([
    ['broken', { kind: 'unreadable' }],
    [JSON.stringify({ schema: 2 }), { kind: 'newer', schema: 2 }]
  ])('preserves a %s document', async (raw, expected) => {
    const file = path.join(directory, 'data.json')
    await fs.writeFile(file, JSON.stringify({ install: raw }))
    const store = createDesktopDocumentStore(directory)
    expect(await store.get('install')).toEqual(expected)
    await expect(store.set('install', install)).rejects.toMatchObject({ kind: expected.kind })
    expect(await fs.readFile(file, 'utf8')).toBe(JSON.stringify({ install: raw }))
    await store.delete('install')
    expect(await store.get('install')).toEqual({ kind: 'absent' })
  })

  it.each(['{', 'null', '[]', '{"install":42}'])('never treats a broken container as absent: %s', async raw => {
    const file = path.join(directory, 'data.json')
    await fs.writeFile(file, raw)
    const store = createDesktopDocumentStore(directory)
    expect(await store.get('install')).toEqual({ kind: 'unreadable' })
    await expect(store.set('hosts', hosts)).rejects.toMatchObject({ kind: 'unreadable' })
    await expect(store.keys('')).rejects.toMatchObject({ kind: 'unreadable' })
    await expect(store.keys('sessions.')).rejects.toMatchObject({ kind: 'unreadable' })
    for (const key of ['install', 'hosts', 'sessions.host', 'missing']) {
      await expect(store.delete(key)).rejects.toMatchObject({ kind: 'unreadable' })
      expect(await fs.readFile(file, 'utf8')).toBe(raw)
    }
    await store.reset()
    expect(await store.keys('')).toEqual([])
    expect(await store.get('install')).toEqual({ kind: 'absent' })
    await store.set('install', install)
    expect(await store.get('install')).toEqual({ kind: 'ok', value: install })
  })

  it('resets every document, including future documents, in the write queue', async () => {
    const file = path.join(directory, 'data.json')
    await fs.writeFile(file, JSON.stringify({ future: '{"schema":2,"extra":true}' }))
    const store = createDesktopDocumentStore(directory)
    await Promise.all([
      store.set('hosts', hosts),
      store.reset(),
      store.set('install', install)
    ])
    expect(await store.keys('')).toEqual(['install'])
    expect(await store.get('hosts')).toEqual({ kind: 'absent' })
    expect(await store.get('future')).toEqual({ kind: 'absent' })
    expect(await store.get('install')).toEqual({ kind: 'ok', value: install })
  })

  it('preserves a corrupt file if reset fails and allows retrying reset', async () => {
    const file = path.join(directory, 'data.json')
    await fs.writeFile(file, '{')
    const rename = vi.fn<typeof fs.rename>().mockRejectedValueOnce(new Error('Interrupted reset')).mockImplementation(fs.rename)
    const store = createDesktopDocumentStore(directory, { ...fs, rename })
    await expect(store.reset()).rejects.toMatchObject({ kind: 'storage' })
    expect(await fs.readFile(file, 'utf8')).toBe('{')
    expect(await fs.readdir(directory)).toEqual(['data.json'])
    expect(await store.get('install')).toEqual({ kind: 'unreadable' })
    await store.reset()
    await store.set('install', install)
    expect(await store.get('install')).toEqual({ kind: 'ok', value: install })
  })

})

describe('desktop secrets', () => {
  it('round-trips through async safeStorage and base64 on disk, including after restart', async () => {
    const encryption = fakeEncryption()
    const store = await createDesktopSecretStore(directory, encryption)
    expect(store.persists).toBe(true)
    expect(await store.get('missing')).toBeNull()
    await store.set('hermes.auth.host', 'secret-token')
    await store.set('xolo.hosts', '["host"]')
    const raw = await fs.readFile(path.join(directory, 'secrets.json'), 'utf8')
    expect(raw).not.toContain('secret-token')
    expect(JSON.parse(raw)).toHaveProperty('hermes.auth.host', Buffer.from('encrypted:secret-token').toString('base64'))
    const restarted = await createDesktopSecretStore(directory, encryption)
    expect(await restarted.get('hermes.auth.host')).toBe('secret-token')
    expect(encryption.decryptStringAsync).toHaveBeenCalledWith(Buffer.from('encrypted:secret-token'))
    await restarted.delete('hermes.auth.host')
    await restarted.delete('absent')
    expect(await restarted.get('hermes.auth.host')).toBeNull()
    expect(await restarted.get('xolo.hosts')).toBe('["host"]')
    if (process.platform !== 'win32') expect((await fs.stat(path.join(directory, 'secrets.json'))).mode & 0o777).toBe(0o600)
    expect(await fs.readdir(directory)).toEqual(['secrets.json'])
  })

  it('writes nothing and reports memory-only under Linux basic_text', async () => {
    const encryption = fakeEncryption()
    encryption.getSelectedStorageBackend.mockReturnValue('basic_text')
    const store = await createDesktopSecretStore(directory, encryption, 'linux')
    expect(store.persists).toBe(false)
    await store.set('token', 'secret-token')
    expect(await store.get('token')).toBe('secret-token')
    expect(await fs.readdir(directory)).toEqual([])
    expect(encryption.encryptStringAsync).not.toHaveBeenCalled()
    expect(encryption.decryptStringAsync).not.toHaveBeenCalled()
    expect(await (await createDesktopSecretStore(directory, encryption, 'linux')).get('token')).toBeNull()
    await store.delete('token')
    expect(await store.get('token')).toBeNull()
  })

  it('leaves an existing encrypted file untouched during a memory-only run', async () => {
    const encryption = fakeEncryption()
    await (await createDesktopSecretStore(directory, encryption, 'linux')).set('token', 'saved')
    const file = path.join(directory, 'secrets.json')
    const original = await fs.readFile(file, 'utf8')
    encryption.getSelectedStorageBackend.mockReturnValue('basic_text')
    const store = await createDesktopSecretStore(directory, encryption, 'linux')
    expect(await store.get('token')).toBeNull()
    await store.set('token', 'temporary')
    await store.delete('token')
    expect(await fs.readFile(file, 'utf8')).toBe(original)
  })

  it('initializes async encryption before selecting Linux storage, and never queries the Linux API elsewhere', async () => {
    const encryption = fakeEncryption()
    encryption.isAsyncEncryptionAvailable.mockImplementation(async () => {
      expect(encryption.getSelectedStorageBackend).not.toHaveBeenCalled()
      return true
    })
    await createDesktopSecretStore(directory, encryption, 'linux')
    expect(encryption.getSelectedStorageBackend).toHaveBeenCalledOnce()
    encryption.getSelectedStorageBackend.mockClear()
    await createDesktopSecretStore(directory, encryption, 'darwin')
    await createDesktopSecretStore(directory, encryption, 'win32')
    expect(encryption.getSelectedStorageBackend).not.toHaveBeenCalled()
  })

  it('serialises encryption and disk writes in invocation order', async () => {
    const encryption = fakeEncryption()
    const blocked = deferred<Buffer>()
    const entered = deferred<void>()
    encryption.encryptStringAsync.mockImplementationOnce(() => { entered.resolve(); return blocked.promise })
    const store = await createDesktopSecretStore(directory, encryption)
    const first = store.set('first', 'one')
    const second = store.set('second', 'two')
    const deleted = store.delete('first')
    await entered.promise
    expect(encryption.encryptStringAsync).toHaveBeenCalledTimes(1)
    blocked.resolve(Buffer.from('encrypted:one'))
    await Promise.all([first, second, deleted])
    expect(await store.get('first')).toBeNull()
    expect(await store.get('second')).toBe('two')
  })

  it('removes only an unreadable ciphertext, and re-encrypts when the key rotates', async () => {
    const encryption = fakeEncryption()
    const store = await createDesktopSecretStore(directory, encryption)
    await store.set('bad', 'discard')
    await store.set('good', 'retain')
    encryption.decryptStringAsync.mockRejectedValueOnce(new Error('Secret in platform error'))
    expect(await store.get('bad')).toBeNull()
    const raw = JSON.parse(await fs.readFile(path.join(directory, 'secrets.json'), 'utf8'))
    expect(raw).not.toHaveProperty('bad')
    encryption.decryptStringAsync.mockResolvedValueOnce({ result: 'retain', shouldReEncrypt: true })
    expect(await store.get('good')).toBe('retain')
    expect(encryption.encryptStringAsync).toHaveBeenLastCalledWith('retain')
  })

  it('deletes invalid base64 without calling decryption', async () => {
    await fs.writeFile(path.join(directory, 'secrets.json'), JSON.stringify({ bad: '!!!' }))
    const encryption = fakeEncryption()
    const store = await createDesktopSecretStore(directory, encryption)
    expect(await store.get('bad')).toBeNull()
    expect(encryption.decryptStringAsync).not.toHaveBeenCalled()
    expect(JSON.parse(await fs.readFile(path.join(directory, 'secrets.json'), 'utf8'))).toEqual({})
  })

  it.each(['{', 'null', '[]', '{"token":42}'])('clears an unreadable secrets container and allows sign-in again: %s', async raw => {
    const file = path.join(directory, 'secrets.json')
    await fs.writeFile(file, raw)
    const store = await createDesktopSecretStore(directory, fakeEncryption())
    expect(await store.get('token')).toBeNull()
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({})
    await store.set('token', 'new-token')
    expect(await store.get('token')).toBe('new-token')
    await fs.writeFile(file, raw)
    await store.delete('token')
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({})
    await fs.writeFile(file, raw)
    await store.set('token', 'replacement')
    expect(await store.get('token')).toBe('replacement')
  })

  it('does not hide I/O failures or replace inaccessible secrets', async () => {
    const file = path.join(directory, 'secrets.json')
    await fs.writeFile(file, '{')
    const store = await createDesktopSecretStore(directory, fakeEncryption(), process.platform, {
      ...fs,
      readFile: async () => { throw new Error('Access denied with secret-token') }
    })
    await expect(store.get('token')).rejects.toMatchObject({ kind: 'storage' })
    await expect(store.set('token', 'new')).rejects.toMatchObject({ kind: 'storage' })
    await expect(store.delete('token')).rejects.toMatchObject({ kind: 'storage' })
    expect(await fs.readFile(file, 'utf8')).toBe('{')
  })

  it('keeps the old secrets on a failed write and allows subsequent writes', async () => {
    const encryption = fakeEncryption()
    const rename = vi.fn<typeof fs.rename>().mockImplementationOnce(fs.rename)
      .mockRejectedValueOnce(new Error('secret-token')).mockImplementation(fs.rename)
    const store = await createDesktopSecretStore(directory, encryption, process.platform, { ...fs, rename })
    await store.set('token', 'old')
    await expect(store.set('token', 'secret-token')).rejects.toThrow('Secret storage is unavailable.')
    expect(await store.get('token')).toBe('old')
    await store.set('token', 'new')
    expect(await store.get('token')).toBe('new')
  })

  it('reports failures without exposing safeStorage errors or poisoning the queue', async () => {
    const encryption = fakeEncryption()
    const store = await createDesktopSecretStore(directory, encryption)
    encryption.encryptStringAsync.mockRejectedValueOnce(new Error('secret-token'))
    await expect(store.set('token', 'secret-token')).rejects.toThrow('Secret storage is unavailable.')
    await store.set('token', 'recovered')
    expect(await store.get('token')).toBe('recovered')
    encryption.isAsyncEncryptionAvailable.mockResolvedValue(false)
    await expect(createDesktopSecretStore(directory, encryption)).rejects.toMatchObject({ kind: 'storage' })
    expect(await fs.readdir(directory)).toEqual(['secrets.json'])
  })
})
