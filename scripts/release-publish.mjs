// Publishes the tested Xolo packages as a GitHub pre-release (design 0009 §6).
//
//   node scripts/release-publish.mjs <metadata-file> <artifacts-dir> <android-min-sdk>
//
// The artifacts directory holds one Actions artifact download per target, each in a
// `xolo-<target>-<tag>-<commit>` directory with exactly its installer. The script checks them
// against the metadata and the remote tag, writes SHA256SUMS.txt, and creates a draft pre-release
// for the tag, then publishes it once the complete asset set with the expected digests is there.
// Running it again after a failure uploads only the missing assets to the same draft.
//
// Every GitHub operation goes through the interface below: `createGitHub` runs it with the `gh`
// CLI, and the tests substitute a fake.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The four packages, their Actions artifact directory and the asset each provides (§4, §5). */
export const ASSETS = [
  { target: 'macos-arm64', name: version => `xolo-${version}-macos-arm64.dmg` },
  { target: 'windows-x64', name: version => `xolo-${version}-windows-x64-setup.exe` },
  { target: 'linux-x64', name: version => `xolo-${version}-linux-amd64.deb` },
  { target: 'android-arm64-v8a', name: version => `xolo-${version}-android-arm64-v8a.apk` }
]

export const SUMS_NAME = 'SHA256SUMS.txt'

/** Each expected asset with the Actions artifact directory it was downloaded into. */
export function expectedArtifacts(metadata) {
  return ASSETS.map(({ target, name }) => ({
    target,
    dir: `xolo-${target}-${metadata.tag}-${metadata.commit}`,
    name: name(metadata.version)
  }))
}

/** The metadata object for a file's text, or an error naming the file and the field that is wrong. */
export function releaseMetadata(text, file) {
  let metadata
  try {
    metadata = JSON.parse(text)
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`, { cause: error })
  }
  for (const field of ['tag', 'commit', 'version']) {
    if (typeof metadata?.[field] !== 'string' || metadata[field] === '') {
      throw new Error(`${file} has no ${field}`)
    }
  }
  if (!/^v\d+\.\d+\.\d+-rc\.\d+$/.test(metadata.tag)) {
    throw new Error(`${file} has the unexpected tag ${metadata.tag}`)
  }
  if (!/^[0-9a-f]{40}$/.test(metadata.commit)) {
    throw new Error(`${file} has the unexpected commit ${metadata.commit}`)
  }
  return metadata
}

/** The SHA-256 of a file, as lowercase hex. */
export async function sha256File(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** The artifact files, checked for the expected names, directories and commit, with their digests. */
export async function loadArtifacts(artifactsDir, metadata) {
  const expected = expectedArtifacts(metadata)
  let entries
  try {
    entries = await readdir(artifactsDir, { withFileTypes: true })
  } catch (error) {
    throw new Error(`cannot read the artifacts directory ${artifactsDir}: ${error.code ?? error.message}`, { cause: error })
  }

  const byDir = new Map(expected.map(artifact => [artifact.dir, artifact]))
  const present = new Set()
  const problems = []
  for (const entry of entries) {
    // A previous run writes it here; it is generated from the packages, not downloaded.
    if (entry.name === SUMS_NAME && entry.isFile()) continue
    if (!entry.isDirectory() || !byDir.has(entry.name)) {
      problems.push(`unexpected ${entry.isDirectory() ? 'directory' : 'file'} ${entry.name} in ${artifactsDir}`)
      continue
    }
    present.add(entry.name)
  }
  for (const artifact of expected) {
    if (!present.has(artifact.dir)) problems.push(`missing artifact directory ${artifact.dir} (expected ${artifact.name})`)
  }

  const files = []
  for (const artifact of expected) {
    if (!present.has(artifact.dir)) continue
    const dir = path.join(artifactsDir, artifact.dir)
    const names = (await readdir(dir)).sort()
    for (const name of names) {
      if (name !== artifact.name) problems.push(`unexpected file ${artifact.dir}/${name} in ${artifactsDir}`)
    }
    if (!names.includes(artifact.name)) {
      problems.push(`missing ${artifact.dir}/${artifact.name} in ${artifactsDir}`)
      continue
    }
    const file = path.join(dir, artifact.name)
    files.push({ ...artifact, path: file, digest: await sha256File(file) })
  }

  if (problems.length > 0) {
    throw new Error(`the artifacts do not match ${metadata.tag} (${metadata.commit}):\n- ${problems.join('\n- ')}`)
  }
  return files
}

/** SHA256SUMS.txt contents in `sha256sum` format, one line per installer, sorted by file name. */
export function sha256Sums(files) {
  return [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(file => `${file.digest}  ${file.name}`)
    .join('\n') + '\n'
}

/** The workflow run that packaged these files, from the variables GitHub Actions sets. */
export function workflowRunUrl(env = process.env) {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run } = env
  return server && repository && run ? `${server}/${repository}/actions/runs/${run}` : null
}

/** The installation notes of §8: provenance, supported systems, checksum verification and steps. */
export function installNotes({ metadata, hermesCommit, androidMinSdk, runUrl }) {
  if (!runUrl) throw new Error('the installation notes need the workflow run URL')
  const asset = target => expectedArtifacts(metadata).find(artifact => artifact.target === target).name
  const mac = asset('macos-arm64')
  const windows = asset('windows-x64')
  const linux = asset('linux-x64')
  const android = asset('android-arm64-v8a')
  return [
    `# Xolo ${metadata.tag}`,
    '',
    `**Tag:** \`${metadata.tag}\``,
    `**Commit:** \`${metadata.commit}\``,
    `**Hermes Agent:** \`${hermesCommit}\``,
    `**Workflow run:** ${runUrl}`,
    '',
    '## Supported systems',
    '',
    '| System | Architecture | File |',
    '|---|---|---|',
    `| macOS 26 | Apple silicon (arm64) | \`${mac}\` |`,
    `| Windows 11 | x64 | \`${windows}\` |`,
    `| Ubuntu 24.04 | x64 (amd64) | \`${linux}\` |`,
    `| Android | arm64-v8a, API ${androidMinSdk} and later | \`${android}\` |`,
    '',
    '## Verify the checksum',
    '',
    `Download the file for your system and \`${SUMS_NAME}\` into one directory, then compare the file's`,
    'SHA-256 with the checksum before you install. Only the line for the file you downloaded has to',
    'match:',
    '',
    '```shell',
    `sha256sum --ignore-missing -c ${SUMS_NAME}        # Linux`,
    `shasum -a 256 --ignore-missing -c ${SUMS_NAME}    # macOS`,
    `(Get-FileHash .\\${windows} -Algorithm SHA256).Hash.ToLower()   # Windows (compare with the line for it)`,
    '```',
    '',
    '## Install',
    '',
    `### macOS — \`${mac}\``,
    '',
    'Mount the DMG, drag Xolo to Applications and open it from there. Gatekeeper can report an',
    'unidentified developer or say it cannot check the app. After verifying the file, use the',
    'per-app **Open Anyway** option in **System Settings → Privacy & Security** if macOS offers it.',
    "[Apple's instructions](https://support.apple.com/en-us/102445).",
    '',
    `### Windows — \`${windows}\``,
    '',
    'Run the installer and launch Xolo from Start. SmartScreen may display **Windows protected your PC**',
    'and show an unknown publisher. After verifying the file, choose **More info → Run anyway** where',
    "the system offers it. Smart App Control or an administrator's policy can block the installer.",
    "[Microsoft's SmartScreen guidance](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation),",
    '[Smart App Control](https://learn.microsoft.com/windows/apps/develop/smart-app-control/overview).',
    '',
    `### Linux — \`${linux}\``,
    '',
    `On Ubuntu 24.04, run \`sudo apt install ./${linux}\` from the download directory, then open Xolo`,
    'from Applications as a regular user. Apt resolves dependencies from the configured repositories.',
    'This file is a local package from GitHub.',
    '',
    `### Android — \`${android}\``,
    '',
    'Open the downloaded APK and grant **Install unknown apps** to the browser or file manager used',
    'for that download if prompted. Complete the install, open Xolo, and revoke that source permission',
    'if it was granted for this installation. Play Protect can scan the APK. Before release, check',
    'which Android developer verification rules apply to direct downloads and register the package',
    'with its release certificate where required for the supported install path.',
    '[Android developer verification](https://developer.android.com/developer-verification/guides/faq).',
    ''
  ].join('\n')
}

const COMMIT_LINE = /^\*\*Commit:\*\* `([0-9a-f]{40})`$/m

/** The commit the release's notes name, when they name one. */
export function notesCommit(body) {
  return typeof body === 'string' ? COMMIT_LINE.exec(body)?.[1] ?? null : null
}

/**
 * What is wrong with a release's assets against the expected names and digests, which are missing,
 * and which were left unfinished by an interrupted upload (to upload again, replacing them).
 */
function auditRelease(release, tag, commit, expected) {
  const present = new Set()
  const problems = []
  const unfinished = new Map()
  for (const asset of release.assets) {
    if (!expected.has(asset.name)) {
      problems.push(`the release ${tag} has an unexpected asset ${asset.name}`)
      continue
    }
    present.add(asset.name)
    if (asset.state !== 'uploaded') {
      unfinished.set(asset.name, asset.state ?? 'unknown')
      continue
    }
    if (asset.digest !== expected.get(asset.name)) {
      problems.push(
        `the asset ${asset.name} on the release ${tag} has SHA-256 ${asset.digest ?? 'none'}, expected ${expected.get(asset.name)}`
      )
    }
  }
  const recorded = notesCommit(release.body)
  if (recorded && recorded !== commit) problems.push(`the release ${tag} is for commit ${recorded}, not ${commit}`)
  const missing = [...expected.keys()].filter(name => !present.has(name))
  return { problems, missing, unfinished }
}

/**
 * Checks the packages and publishes them for the tag. Returns `verified` when the release was
 * already published with the expected assets, `published` when this run published it.
 */
export async function publishRelease({
  metadata,
  artifactsDir,
  androidMinSdk,
  github,
  hermesCommit,
  runUrl,
  log = () => {}
}) {
  const { tag, commit } = metadata

  const remote = await github.tagCommit(tag)
  if (remote !== commit) throw new Error(`the tag ${tag} resolves to ${remote ?? 'nothing'}, not ${commit}`)

  const files = await loadArtifacts(artifactsDir, metadata)
  const sums = sha256Sums(files)
  const sumsPath = path.join(artifactsDir, SUMS_NAME)
  await writeFile(sumsPath, sums)

  const expected = new Map(files.map(file => [file.name, file.digest]))
  expected.set(SUMS_NAME, createHash('sha256').update(sums).digest('hex'))
  const uploads = new Map(files.map(file => [file.name, file.path]))
  uploads.set(SUMS_NAME, sumsPath)

  let release = await github.findRelease(tag)
  if (release && !release.draft) {
    const { problems, missing, unfinished } = auditRelease(release, tag, commit, expected)
    const failure = [
      ...(release.prerelease ? [] : [`the release ${tag} is published, but not as a pre-release`]),
      ...problems,
      ...[...unfinished].map(([name, state]) => `the asset ${name} on the release ${tag} is ${state}, not uploaded`),
      ...missing.map(name => `the release ${tag} is missing ${name}`)
    ]
    if (failure.length > 0) {
      throw new Error(`the published release ${tag} does not have the tested assets:\n- ${failure.join('\n- ')}`)
    }
    log(`The release ${tag} is already published with the expected assets; nothing to do.`)
    return { status: 'verified', tag }
  }

  if (!release) {
    log(`Creating the draft release ${tag}`)
    await github.createDraft(tag, installNotes({ metadata, hermesCommit, androidMinSdk, runUrl }))
    release = await github.findRelease(tag)
    if (!release) throw new Error(`the draft release ${tag} is missing right after creating it`)
  }

  const { problems, missing, unfinished } = auditRelease(release, tag, commit, expected)
  if (!notesCommit(release.body)) problems.push(`the draft release ${tag} does not name its commit`)
  if (problems.length > 0) {
    throw new Error(`the draft release ${tag} conflicts with the tested assets:\n- ${problems.join('\n- ')}`)
  }
  for (const name of [...expected.keys()].filter(key => missing.includes(key) || unfinished.has(key))) {
    log(`Uploading ${name}`)
    await github.upload(tag, uploads.get(name), { replace: unfinished.has(name) })
  }

  release = await github.findRelease(tag)
  const after = auditRelease(release ?? { assets: [] }, tag, commit, expected)
  const failure = [
    ...after.problems,
    ...[...after.unfinished].map(([name, state]) => `the asset ${name} on the draft release ${tag} is ${state}, not uploaded`),
    ...after.missing.map(name => `the draft release ${tag} is missing ${name}`)
  ]
  if (failure.length > 0) throw new Error(`the draft release ${tag} is not ready to publish:\n- ${failure.join('\n- ')}`)

  log(`Publishing ${tag} as a pre-release`)
  await github.publish(tag)
  return { status: 'published', tag }
}

const run = args => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

const notFound = error => /not found|HTTP 404/i.test(`${error?.stderr ?? ''} ${error?.message ?? ''}`)

/** The GitHub interface, implemented with the `gh` CLI and the REST API for the tag. */
export function createGitHub({ repository = process.env.GITHUB_REPOSITORY } = {}) {
  if (!repository) throw new Error('GITHUB_REPOSITORY must be set to read the remote tag')
  const api = route => JSON.parse(run(['api', `repos/${repository}/${route}`]))

  return {
    /** The commit the remote tag points at, peeling annotated tags. */
    async tagCommit(tag) {
      let object = api(`git/ref/tags/${encodeURIComponent(tag)}`).object
      while (object.type === 'tag') object = api(`git/tags/${object.sha}`).object
      return object.type === 'commit' ? object.sha : null
    },

    /** The release for the tag, with its assets and digests, or null when there is none. */
    async findRelease(tag) {
      let output
      try {
        output = run(['release', 'view', tag, '--repo', repository, '--json', 'isDraft,isPrerelease,body,assets'])
      } catch (error) {
        if (notFound(error)) return null
        throw error
      }
      const release = JSON.parse(output)
      return {
        draft: release.isDraft,
        prerelease: release.isPrerelease,
        body: release.body ?? '',
        assets: (release.assets ?? []).map(asset => ({
          name: asset.name,
          digest: asset.digest ? asset.digest.replace(/^sha256:/i, '').toLowerCase() : null,
          state: asset.state ?? 'uploaded'
        }))
      }
    },

    async createDraft(tag, notes) {
      run([
        'release',
        'create',
        tag,
        '--repo',
        repository,
        '--verify-tag',
        '--draft',
        '--prerelease',
        '--title',
        tag,
        '--notes',
        notes
      ])
    },

    async upload(tag, file, { replace = false } = {}) {
      run(['release', 'upload', tag, file, '--repo', repository, ...(replace ? ['--clobber'] : [])])
    },

    async publish(tag) {
      run(['release', 'edit', tag, '--repo', repository, '--draft=false', '--prerelease'])
    }
  }
}

async function main() {
  const [metadataFile, artifactsDir, minSdkArg] = process.argv.slice(2)
  if (!metadataFile || !artifactsDir || !minSdkArg) {
    throw new Error('usage: release-publish.mjs <metadata-file> <artifacts-dir> <android-min-sdk>')
  }
  const androidMinSdk = Number(minSdkArg)
  if (!Number.isInteger(androidMinSdk) || androidMinSdk < 1) {
    throw new Error(`the Android minimum SDK ${minSdkArg} is not a positive integer`)
  }

  let text
  try {
    text = await readFile(metadataFile, 'utf8')
  } catch (error) {
    throw new Error(`cannot read the metadata file ${metadataFile}: ${error.code ?? error.message}`, { cause: error })
  }
  const metadata = releaseMetadata(text, metadataFile)

  const propertiesFile = path.join(root, 'spec/hermes/contract.properties')
  const hermesCommit = /^commit=([0-9a-f]{40})$/m.exec(await readFile(propertiesFile, 'utf8'))?.[1]
  if (!hermesCommit) throw new Error(`${propertiesFile} has no commit=<40 hex digits> line`)

  const runUrl = workflowRunUrl(process.env)
  if (!runUrl) throw new Error('GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_RUN_ID must be set to link the workflow run')

  const result = await publishRelease({
    metadata,
    artifactsDir: path.resolve(artifactsDir),
    androidMinSdk,
    github: createGitHub(),
    hermesCommit,
    runUrl,
    log: message => console.log(message)
  })
  console.log(`${metadata.tag}: ${result.status}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
