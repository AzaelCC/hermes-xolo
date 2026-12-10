import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  SUMS_NAME,
  expectedArtifacts,
  installNotes,
  loadArtifacts,
  notesCommit,
  publishRelease,
  releaseMetadata,
  sha256File,
  sha256Sums,
  workflowRunUrl
} from './release-publish.mjs'

const TAG = 'v0.1.0-rc.1'
const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const OTHER = 'fedcba9876543210fedcba9876543210fedcba98'
const HERMES = '2e0157dd930767521e3f9ed1a7f61a7b59a0576d'
const RUN_URL = 'https://github.com/AzaelCC/hermes-xolo/actions/runs/123'

const metadata = {
  tag: TAG,
  commit: COMMIT,
  version: '0.1.0-rc.1',
  androidVersionCode: 10001,
  macShortVersion: '0.1.0',
  macBundleVersion: '2.0.1',
  windowsFileVersion: '0.1.0.1',
  debVersion: '0.1.0~rc.1'
}

const names = () => expectedArtifacts(metadata).map(artifact => artifact.name)
const macName = names()[0]
const windowsName = names()[1]
const linuxName = names()[2]
const androidName = names()[3]

const temporary = []
afterEach(async () => {
  for (const dir of temporary.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** A temp artifacts directory with the four packages, optionally missing or with stray files. */
async function artifacts({ skip = [], extra = [], inside = [] } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'xolo-release-publish-'))
  temporary.push(dir)
  for (const artifact of expectedArtifacts(metadata)) {
    const sub = path.join(dir, artifact.dir)
    await mkdir(sub, { recursive: true })
    if (!skip.includes(artifact.target)) await writeFile(path.join(sub, artifact.name), `the ${artifact.target} installer\n`)
  }
  for (const name of extra) await writeFile(path.join(dir, name), 'stray\n')
  for (const { target, name } of inside) {
    const artifact = expectedArtifacts(metadata).find(candidate => candidate.target === target)
    await writeFile(path.join(dir, artifact.dir, name), 'stray\n')
  }
  return dir
}

const hashOf = buffer => createHash('sha256').update(buffer).digest('hex')

/** A release as the fake would hold it, built from the local files. */
async function releaseFor(dir, { draft = false, change, extraAssets = [], body } = {}) {
  const files = await loadArtifacts(dir, metadata)
  const sums = sha256Sums(files)
  const assets = files.map(file => ({ name: file.name, digest: file.digest, state: 'uploaded' }))
  assets.push({ name: SUMS_NAME, digest: hashOf(sums), state: 'uploaded' })
  if (change) change(assets)
  assets.push(...extraAssets)
  return {
    tag: TAG,
    draft,
    prerelease: true,
    body: body ?? installNotes({ metadata, hermesCommit: HERMES, androidMinSdk: 26, runUrl: RUN_URL }),
    assets
  }
}

/** The GitHub interface of the script, backed by memory and recording every call. */
function fakeGitHub({ remote = COMMIT, release = null, unfinishedUploads = [] } = {}) {
  const calls = []
  let current = release ? structuredClone(release) : null
  return {
    calls,
    get release() {
      return current
    },
    async tagCommit(tag) {
      calls.push(['tagCommit', tag])
      return remote
    },
    async findRelease(tag) {
      calls.push(['findRelease', tag])
      return current ? structuredClone(current) : null
    },
    async createDraft(tag, notes) {
      calls.push(['createDraft', tag, notes])
      current = { tag, draft: true, prerelease: true, body: notes, assets: [] }
    },
    async upload(tag, file, { replace = false } = {}) {
      const name = path.basename(file)
      calls.push(['upload', tag, name, replace])
      const unfinished = unfinishedUploads.includes(name)
      const asset = {
        name,
        digest: unfinished ? null : await sha256File(file),
        state: unfinished ? 'starter' : 'uploaded'
      }
      const index = current.assets.findIndex(candidate => candidate.name === name)
      if (index >= 0) current.assets[index] = asset
      else current.assets.push(asset)
    },
    async publish(tag) {
      calls.push(['publish', tag])
      current.draft = false
      current.prerelease = true
    }
  }
}

const call = (dir, github) =>
  publishRelease({ metadata, artifactsDir: dir, androidMinSdk: 26, github, hermesCommit: HERMES, runUrl: RUN_URL })

const mutations = github => github.calls.filter(([name]) => name === 'createDraft' || name === 'upload' || name === 'publish')
const uploads = github => github.calls.filter(([name]) => name === 'upload').map(([, , file]) => file)

describe('releaseMetadata', () => {
  it('reads the fields the publish needs', () => {
    expect(releaseMetadata(JSON.stringify(metadata), 'release-metadata.json')).toEqual(metadata)
  })

  it('names the file each time', () => {
    expect(() => releaseMetadata('{', 'release-metadata.json')).toThrow('release-metadata.json is not valid JSON')
    expect(() => releaseMetadata(JSON.stringify({ ...metadata, tag: 'v0.1.0' }), 'release-metadata.json')).toThrow(
      'release-metadata.json has the unexpected tag v0.1.0'
    )
    expect(() => releaseMetadata(JSON.stringify({ ...metadata, commit: 'abc' }), 'release-metadata.json')).toThrow(
      'release-metadata.json has the unexpected commit abc'
    )
    expect(() => releaseMetadata(JSON.stringify({ tag: TAG }), 'release-metadata.json')).toThrow(
      'release-metadata.json has no commit'
    )
  })
})

describe('loadArtifacts', () => {
  it('finds the four packages in their artifact directories', async () => {
    const dir = await artifacts()
    expect((await loadArtifacts(dir, metadata)).map(file => file.name)).toEqual(names())
  })

  it('names a missing installer', async () => {
    const dir = await artifacts({ skip: ['linux-x64'] })
    await expect(call(dir, fakeGitHub())).rejects.toThrow(
      `missing xolo-linux-x64-${TAG}-${COMMIT}/${linuxName} in ${dir}`
    )
  })

  it('names an unexpected file at the top of the artifacts directory', async () => {
    const dir = await artifacts({ extra: ['notes.txt'] })
    await expect(call(dir, fakeGitHub())).rejects.toThrow(`unexpected file notes.txt in ${dir}`)
  })

  it('names an unexpected file inside an artifact directory', async () => {
    const dir = await artifacts({ inside: [{ target: 'macos-arm64', name: 'README.txt' }] })
    await expect(call(dir, fakeGitHub())).rejects.toThrow(
      `unexpected file xolo-macos-arm64-${TAG}-${COMMIT}/README.txt in ${dir}`
    )
  })

  it('names an artifact of another commit', async () => {
    const dir = await artifacts()
    const wrong = `xolo-macos-arm64-${TAG}-${OTHER}`
    await rename(path.join(dir, `xolo-macos-arm64-${TAG}-${COMMIT}`), path.join(dir, wrong))
    const error = await call(dir, fakeGitHub()).catch(failure => failure)
    expect(error.message).toContain(`unexpected directory ${wrong} in ${dir}`)
    expect(error.message).toContain(`missing artifact directory xolo-macos-arm64-${TAG}-${COMMIT}`)
  })

  it('accepts the SHA256SUMS.txt a previous run wrote', async () => {
    const dir = await artifacts({ extra: [SUMS_NAME] })
    await expect(loadArtifacts(dir, metadata)).resolves.toHaveLength(4)
  })

  it('names a directory it cannot read', async () => {
    const missing = path.join(tmpdir(), 'xolo-release-publish-does-not-exist')
    await expect(loadArtifacts(missing, metadata)).rejects.toThrow(`cannot read the artifacts directory ${missing}`)
  })
})

describe('publishRelease', () => {
  it('creates the draft, uploads the five files and publishes', async () => {
    const dir = await artifacts()
    const github = fakeGitHub()
    await expect(call(dir, github)).resolves.toEqual({ status: 'published', tag: TAG })
    expect(uploads(github)).toEqual([macName, windowsName, linuxName, androidName, SUMS_NAME])
    expect(github.calls.filter(([name]) => name === 'publish')).toHaveLength(1)
    expect(github.release.draft).toBe(false)
    expect(github.release.body).toContain(`**Commit:** \`${COMMIT}\``)
    expect(github.release.assets).toHaveLength(5)
  })

  it('fails when the remote tag no longer resolves to the commit', async () => {
    const dir = await artifacts()
    const github = fakeGitHub({ remote: OTHER })
    await expect(call(dir, github)).rejects.toThrow(`the tag ${TAG} resolves to ${OTHER}, not ${COMMIT}`)
    expect(mutations(github)).toEqual([])
  })

  it('uploads only the missing assets to a draft, then publishes', async () => {
    const dir = await artifacts()
    const full = await releaseFor(dir, { draft: true })
    const partial = { ...full, assets: full.assets.filter(asset => asset.name === macName) }
    const github = fakeGitHub({ release: partial })
    await expect(call(dir, github)).resolves.toEqual({ status: 'published', tag: TAG })
    expect(uploads(github)).toEqual([windowsName, linuxName, androidName, SUMS_NAME])
    expect(github.calls.some(([name]) => name === 'createDraft')).toBe(false)
    expect(github.release.assets.map(asset => asset.name).sort()).toEqual([...names(), SUMS_NAME].sort())
    expect(github.release.draft).toBe(false)
  })

  it('re-uploads an asset an interrupted upload left unfinished', async () => {
    const dir = await artifacts()
    const full = await releaseFor(dir, { draft: true })
    const starter = { name: macName, digest: null, state: 'starter' }
    const partial = { ...full, assets: [starter, ...full.assets.filter(asset => asset.name !== macName)] }
    const github = fakeGitHub({ release: partial })
    await expect(call(dir, github)).resolves.toEqual({ status: 'published', tag: TAG })
    const upload = github.calls.find(([name, , file]) => name === 'upload' && file === macName)
    expect(upload?.[3]).toBe(true)
    expect(github.release.assets.find(asset => asset.name === macName)).toMatchObject({
      state: 'uploaded',
      digest: (await loadArtifacts(dir, metadata))[0].digest
    })
    expect(github.release.draft).toBe(false)
  })

  it('reports success without editing an already published release', async () => {
    const dir = await artifacts()
    const github = fakeGitHub({ release: await releaseFor(dir) })
    const before = structuredClone(github.release)
    await expect(call(dir, github)).resolves.toEqual({ status: 'verified', tag: TAG })
    expect(mutations(github)).toEqual([])
    expect(github.release).toEqual(before)
  })

  it('fails on a digest mismatch without editing the release', async () => {
    const dir = await artifacts()
    const changed = await releaseFor(dir, {
      change: assets => {
        assets.find(asset => asset.name === macName).digest = OTHER
      }
    })
    const github = fakeGitHub({ release: changed })
    const error = await call(dir, github).catch(failure => failure)
    expect(error.message).toContain(`the asset ${macName} on the release ${TAG} has SHA-256 ${OTHER}`)
    expect(mutations(github)).toEqual([])
  })

  it('fails on a conflicting draft', async () => {
    const dir = await artifacts()
    const release = await releaseFor(dir, { draft: true, extraAssets: [{ name: 'old-notes.txt', digest: OTHER }] })
    const github = fakeGitHub({ release })
    const error = await call(dir, github).catch(failure => failure)
    expect(error.message).toContain(`the draft release ${TAG} conflicts with the tested assets`)
    expect(error.message).toContain(`the release ${TAG} has an unexpected asset old-notes.txt`)
    expect(mutations(github)).toEqual([])
  })

  it('fails on a draft made for another commit', async () => {
    const dir = await artifacts()
    const notes = installNotes({ metadata, hermesCommit: HERMES, androidMinSdk: 26, runUrl: RUN_URL })
    const release = await releaseFor(dir, { draft: true, body: notes.replace(COMMIT, OTHER) })
    await expect(call(dir, fakeGitHub({ release }))).rejects.toThrow(
      `the release ${TAG} is for commit ${OTHER}, not ${COMMIT}`
    )
  })

  it('fails on a published release that lacks an asset', async () => {
    const dir = await artifacts()
    const release = await releaseFor(dir)
    release.assets = release.assets.filter(asset => asset.name !== linuxName)
    const github = fakeGitHub({ release })
    await expect(call(dir, github)).rejects.toThrow(`is missing ${linuxName}`)
    expect(mutations(github)).toEqual([])
  })

  it('fails on a published release with an unfinished asset', async () => {
    const dir = await artifacts()
    const release = await releaseFor(dir)
    release.assets = release.assets.map(asset => (asset.name === macName ? { name: macName, digest: null, state: 'starter' } : asset))
    const github = fakeGitHub({ release })
    await expect(call(dir, github)).rejects.toThrow(`the asset ${macName} on the release ${TAG} is starter, not uploaded`)
    expect(mutations(github)).toEqual([])
  })

  it('fails on a release published as a full release', async () => {
    const dir = await artifacts()
    const release = await releaseFor(dir)
    release.prerelease = false
    const github = fakeGitHub({ release })
    await expect(call(dir, github)).rejects.toThrow(`the release ${TAG} is published, but not as a pre-release`)
    expect(mutations(github)).toEqual([])
  })

  it('refuses to publish while an uploaded asset is still unfinished', async () => {
    const dir = await artifacts()
    const github = fakeGitHub({ unfinishedUploads: [linuxName] })
    await expect(call(dir, github)).rejects.toThrow(
      `the asset ${linuxName} on the draft release ${TAG} is starter, not uploaded`
    )
    expect(github.calls.some(([name]) => name === 'publish')).toBe(false)
  })

  it('fails on a draft that does not name its commit', async () => {
    const dir = await artifacts()
    const release = await releaseFor(dir, { draft: true, body: 'Notes were edited.' })
    await expect(call(dir, fakeGitHub({ release }))).rejects.toThrow(`the draft release ${TAG} does not name its commit`)
  })
})

describe('sha256Sums', () => {
  it('writes one sha256sum line per installer, sorted by name', async () => {
    const dir = await artifacts()
    const files = await loadArtifacts(dir, metadata)
    const text = sha256Sums(files)
    const lines = text.trimEnd().split('\n')
    expect(lines).toHaveLength(4)
    for (const line of lines) expect(line).toMatch(/^[0-9a-f]{64} {2}xolo-\S+$/)
    expect(lines.map(line => line.split('  ')[1])).toEqual([...names()].sort())
    for (const file of files) {
      expect(text).toContain(`${hashOf(await readFile(file.path))}  ${file.name}`)
    }
  })
})

describe('installNotes', () => {
  const notes = installNotes({ metadata, hermesCommit: HERMES, androidMinSdk: 26, runUrl: RUN_URL })

  it('names the tag, commit, Hermes Agent commit and workflow run', () => {
    expect(notes).toContain(`**Tag:** \`${TAG}\``)
    expect(notes).toContain(`**Commit:** \`${COMMIT}\``)
    expect(notes).toContain(`**Hermes Agent:** \`${HERMES}\``)
    expect(notes).toContain(`**Workflow run:** ${RUN_URL}`)
    expect(notesCommit(notes)).toBe(COMMIT)
  })

  it('names every supported system, installer and checksum command', () => {
    for (const text of [
      'macOS 26',
      'Apple silicon (arm64)',
      'Windows 11',
      'Ubuntu 24.04',
      'x64 (amd64)',
      'arm64-v8a, API 26 and later',
      ...names(),
      'sha256sum --ignore-missing -c SHA256SUMS.txt',
      'shasum -a 256 --ignore-missing -c SHA256SUMS.txt',
      `(Get-FileHash .\\${windowsName} -Algorithm SHA256).Hash.ToLower()`
    ]) {
      expect(notes).toContain(text)
    }
  })

  it('carries every step and warning of the install table', () => {
    for (const text of [
      'Mount the DMG, drag Xolo to Applications',
      'Open Anyway',
      'Windows protected your PC',
      'More info → Run anyway',
      'Smart App Control',
      'sudo apt install ./' + linuxName,
      'Install unknown apps',
      'Play Protect'
    ]) {
      expect(notes).toContain(text)
    }
  })

  it('refuses to render without the workflow run', () => {
    expect(() => installNotes({ metadata, hermesCommit: HERMES, androidMinSdk: 26 })).toThrow('workflow run URL')
  })
})

describe('workflowRunUrl', () => {
  it('builds the run link from the variables GitHub Actions sets', () => {
    expect(
      workflowRunUrl({ GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'A/B', GITHUB_RUN_ID: '9' })
    ).toBe('https://github.com/A/B/actions/runs/9')
  })

  it('has none outside GitHub Actions', () => {
    expect(workflowRunUrl({})).toBeNull()
  })
})
