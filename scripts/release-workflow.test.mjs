// Checks the static rules of the release workflow (design 0009 §2, §6, §7).
//
// The workflow cannot be exercised until a release tag is pushed (#58), so its security boundaries
// are asserted here from the parsed file: what starts it, which repository may run it, which job may
// write, where the signing secrets may appear, and that nothing but pnpm downloads is cached.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { ASSETS } from './release-publish.mjs'

const upstream = 'AzaelCC/hermes-xolo'
const source = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
const workflow = parse(source)
const jobs = workflow.jobs

const steps = Object.values(jobs).flatMap(job => job.steps ?? [])
const usesOf = value =>
  value === null || typeof value !== 'object'
    ? []
    : Array.isArray(value)
      ? value.flatMap(usesOf)
      : Object.entries(value).flatMap(([key, child]) =>
          key === 'uses' && typeof child === 'string' ? [child] : usesOf(child)
        )
const allUses = usesOf(workflow)

/** The single step of a job whose name matches, so a test reads the step instead of the job. */
function step(job, pattern) {
  const found = jobs[job].steps.filter(candidate => pattern.test(candidate.name ?? ''))
  expect(found, `one step of ${job} named ${pattern}`).toHaveLength(1)
  return found[0]
}

describe('release workflow', () => {
  it('has the four jobs of design 0009 §2 and nothing else', () => {
    expect(Object.keys(jobs).sort()).toEqual(['package_android', 'package_desktop', 'prepare', 'publish'])
  })

  it('runs only for v* tag pushes', () => {
    // A pull request or a dispatch could reach the signing key or publish without a tagged,
    // reviewed commit (#57, design 0009 §7).
    expect(Object.keys(workflow.on)).toEqual(['push'])
    expect(workflow.on.push).toEqual({ tags: ['v*'] })
  })

  it('gates every job to the upstream repository', () => {
    for (const [name, job] of Object.entries(jobs)) {
      expect(job.if, name).toBe(`github.repository == '${upstream}'`)
    }
  })

  it('grants write access only to publish, and read everywhere else', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' })
    for (const [name, job] of Object.entries(jobs)) {
      if (name === 'publish') expect(job.permissions).toEqual({ contents: 'write' })
      else expect(job.permissions, name).toBeUndefined()
    }
  })

  it('passes the Android secrets to the signing step alone', () => {
    const withSecrets = steps.filter(candidate => JSON.stringify(candidate).includes('secrets.'))
    expect(withSecrets).toHaveLength(1)
    const [signing] = withSecrets

    expect(signing.name).toMatch(/^sign/i)
    expect(jobs.package_android.steps).toContain(signing)
    // A job-level env or with would expose them to every step of the job.
    for (const [name, job] of Object.entries(jobs)) {
      const { steps: _steps, ...withoutSteps } = job
      expect(JSON.stringify(withoutSteps), name).not.toContain('secrets.')
    }

    const secrets = Object.entries(signing.env).filter(([name]) => name.startsWith('ANDROID_'))
    expect(secrets.map(([name]) => name).sort()).toEqual(
      [
        'ANDROID_KEYSTORE_BASE64',
        'ANDROID_KEYSTORE_PASSWORD',
        'ANDROID_KEY_ALIAS',
        'ANDROID_KEY_PASSWORD',
        'ANDROID_SIGNING_CERT_SHA256'
      ].sort()
    )
    for (const [name, value] of secrets) expect(value, name).toBe(`\${{ secrets.${name} }}`)
    // Nothing else in the file names a secret, whatever the shape of the reference.
    const names = [...source.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map(match => match[1])
    expect([...new Set(names)].every(name => name.startsWith('ANDROID_'))).toBe(true)
  })

  it('puts the Android job in the android-release environment and publish behind release-publish', () => {
    expect(jobs.package_android.environment).toBe('android-release')
    expect(jobs.publish.environment).toBe('release-publish')
    expect(Object.values(jobs).filter(job => job.environment !== undefined)).toHaveLength(2)
  })

  it('pins every action to a full commit SHA', () => {
    expect(allUses.length).toBeGreaterThan(8)
    for (const uses of allUses) {
      expect(uses).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+(?:\/[a-z0-9-]+)*@[0-9a-f]{40}$/i)
    }
  })

  it('keeps checkout credentials out of later steps', () => {
    const checkouts = steps.filter(candidate => candidate.uses?.startsWith('actions/checkout@'))
    expect(checkouts).toHaveLength(Object.keys(jobs).length)
    for (const checkout of checkouts) expect(checkout.with?.['persist-credentials']).toBe(false)
  })

  it('caches pnpm downloads and nothing else', () => {
    expect(allUses.filter(uses => uses.startsWith('actions/cache') || uses.startsWith('gradle/'))).toEqual([])
    expect(source).not.toMatch(/restore-keys|cache-disabled|cache-read-only/)

    const caches = steps.filter(candidate => candidate.with && 'cache' in candidate.with)
    expect(caches.length).toBeGreaterThan(0)
    for (const cached of caches) expect(cached.with.cache).toBe('pnpm')
  })

  it('validates the tag in prepare before any build', () => {
    const prepare = jobs.prepare.steps
    const checkout = prepare.find(candidate => candidate.uses?.startsWith('actions/checkout@'))
    // Ancestry against origin/main needs main's history, not only the tagged commit.
    expect(checkout.with['fetch-depth']).toBe(0)

    const ancestry = prepare.find(candidate => candidate.run?.includes('git merge-base --is-ancestor'))
    expect(ancestry.run).toContain('origin/main')
    expect(ancestry.run).toContain('exit 1')

    const metadata = prepare.find(candidate => candidate.run?.includes('scripts/release-metadata.mjs'))
    expect(metadata.run).toContain('"$TAG" "$COMMIT"')

    expect(jobs.prepare.outputs.commit).toBe('${{ steps.tag.outputs.commit }}')
    expect(jobs.package_desktop.needs).toBe('prepare')
    expect(jobs.package_android.needs).toBe('prepare')
    expect(jobs.publish.needs).toEqual(['prepare', 'package_desktop', 'package_android'])
  })

  it('names each artifact after its target, tag and commit', () => {
    const uploads = steps.filter(candidate => candidate.uses?.startsWith('actions/upload-artifact@'))
    expect(uploads).toHaveLength(3)
    for (const upload of uploads) {
      expect(upload.with.name).toContain('${{ github.ref_name }}')
      expect(upload.with.name).toMatch(/commit \}\}$/)
      expect(upload.with['if-no-files-found']).toBe('error')
    }
    // The desktop job uploads one installer per matrix leg, so its name carries the target.
    expect(step('package_desktop', /^upload the installer$/i).with.name).toContain('${{ matrix.target }}-')
    expect(step('package_android', /^upload the APK$/i).with.name).toMatch(/^xolo-android-arm64-v8a-/)
  })

  it('summarises the four artifacts and links the smoke report on #22', () => {
    const summaries = steps.filter(candidate => candidate.run?.includes('GITHUB_STEP_SUMMARY'))
    expect(summaries).toHaveLength(1)
    const [summary] = summaries
    expect(jobs.prepare.steps).toContain(summary)

    for (const { target } of ASSETS) expect(summary.run).toContain(target)
    expect(summary.run).toContain('issues/22')
    // Named from the validated commit, so the summary and the artifact names cannot drift.
    expect(summary.env.COMMIT).toBe('${{ steps.tag.outputs.commit }}')
  })

  it('builds the desktop packages on the runners of design 0009 §4', () => {
    expect(jobs.package_desktop.strategy.matrix.include).toEqual([
      { target: 'macos-arm64', os: 'macos-latest' },
      { target: 'windows-x64', os: 'windows-latest' },
      { target: 'linux-x64', os: 'ubuntu-24.04' }
    ])
    expect(jobs.package_desktop['runs-on']).toBe('${{ matrix.os }}')
    expect(jobs.package_desktop.strategy['fail-fast']).toBe(false)
  })

  it('builds and signs Android as two steps, and exposes min_sdk', () => {
    const packageStep = step('package_android', /^package the unsigned APK$/i)
    expect(packageStep.run).toBe('pnpm --filter @xolo/app run package:android -- "$METADATA"')

    const signing = step('package_android', /^sign and verify the APK$/i)
    expect(signing.id).toBe('sign')
    expect(signing.run).toContain('run sign:android')
    expect(signing.run).toContain('min_sdk')

    expect(jobs.package_android.outputs.min_sdk).toBe('${{ steps.sign.outputs.min_sdk }}')
    expect(step('publish', /^publish$/i).env.MIN_SDK).toBe('${{ needs.package_android.outputs.min_sdk }}')
  })

  it('gives every consumer the metadata artifact prepare uploaded', () => {
    // prepare names it with its own step output; the other jobs can only match its value.
    const uploaded = step('prepare', /^upload the release metadata$/i).with.name
    expect(uploaded).toBe('release-metadata-${{ github.ref_name }}-${{ steps.tag.outputs.commit }}')

    for (const job of ['package_desktop', 'package_android', 'publish']) {
      const downloads = jobs[job].steps.filter(candidate => candidate.uses?.startsWith('actions/download-artifact@'))
      const metadata = downloads.find(candidate => candidate.with.name?.startsWith('release-metadata-'))
      expect(metadata, job).toBeDefined()
      expect(metadata.with.name, job).toBe(
        'release-metadata-${{ github.ref_name }}-${{ needs.prepare.outputs.commit }}'
      )
      expect(metadata.with.path, job).toContain('/release-metadata')
    }
  })

  it('has publish download this run’s four packages by name, and no other', () => {
    const [packages] = jobs.publish.steps
      .filter(candidate => candidate.uses?.startsWith('actions/download-artifact@'))
      .filter(candidate => candidate.with.pattern !== undefined)
    expect(packages.with.pattern).toBe('xolo-*-${{ github.ref_name }}-${{ needs.prepare.outputs.commit }}')
    expect(packages.with.path).toContain('/artifacts')
    // download-artifact reads the current run unless a run-id is given; neither token is passed.
    expect(packages.with).not.toHaveProperty('run-id')
    expect(packages.with).not.toHaveProperty('github-token')
  })

  it('publishes with the script of #56 and the environment token', () => {
    const publishStep = step('publish', /^publish$/i)
    expect(publishStep.run).toBe('node scripts/release-publish.mjs "$METADATA" "$ARTIFACTS" "$MIN_SDK"')
    expect(publishStep.env.GH_TOKEN).toBe('${{ github.token }}')
  })
})
