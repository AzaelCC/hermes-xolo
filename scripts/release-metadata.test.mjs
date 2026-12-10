import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { releaseMetadata } from './release-metadata.mjs'

const SHA = '3f2b1c9d8e7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c'
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'release-metadata.mjs')

/** Compares dot-separated decimal versions field by field, as the platforms do. */
const compare = (a, b) => {
  const left = String(a).split('.').map(Number)
  const right = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference !== 0) return Math.sign(difference)
  }
  return 0
}

const metadata = (tag, commit = SHA) => releaseMetadata(tag, commit)

describe('releaseMetadata', () => {
  it('returns the fields and values of design 0009 §3 for v0.1.0-rc.1, plus the DEB version', () => {
    expect(metadata('v0.1.0-rc.1')).toEqual({
      tag: 'v0.1.0-rc.1',
      commit: SHA,
      version: '0.1.0-rc.1',
      androidVersionCode: 10001,
      macShortVersion: '0.1.0',
      macBundleVersion: '2.0.1',
      windowsFileVersion: '0.1.0.1',
      debVersion: '0.1.0~rc.1'
    })
  })

  it('versions the DEB and the app manifest from the tag', () => {
    const result = metadata('v0.12.34-rc.7')
    expect(result.version).toBe('0.12.34-rc.7')
    expect(result.debVersion).toBe('0.12.34~rc.7')
    expect(result.macShortVersion).toBe('0.12.34')
    expect(result.androidVersionCode).toBe(123407)
    expect(result.macBundleVersion).toBe('13.34.7')
    expect(result.windowsFileVersion).toBe('0.12.34.7')
  })

  it.each([
    ['a stable tag', 'v0.1.0', 'stable tag'],
    ['a tag without the v', '0.1.0-rc.1', 'not a release tag'],
    ['a leading zero in the major version', 'v00.1.0-rc.1', 'non-canonical number 00'],
    ['a leading zero in the minor version', 'v0.01.0-rc.1', 'non-canonical number 01'],
    ['a leading zero in the patch version', 'v0.1.00-rc.1', 'non-canonical number 00'],
    ['a leading zero in the candidate', 'v0.1.0-rc.01', 'non-canonical number 01'],
    ['a major version above 99', 'v100.0.0-rc.1', 'major 100 above 99'],
    ['a minor version above 99', 'v0.100.0-rc.1', 'minor 100 above 99'],
    ['a patch version above 99', 'v0.1.100-rc.1', 'patch 100 above 99'],
    ['candidate 0', 'v0.1.0-rc.0', 'candidate 0'],
    ['a candidate above 98', 'v0.1.0-rc.99', 'candidate 99'],
    ['a candidate too long to hold in a double', 'v0.1.0-rc.12345678901234567890', 'candidate 12345678901234567890'],
    ['a major version too long to hold in a double', 'v12345678901234567890.0.0-rc.1', 'major 12345678901234567890 above 99'],
    ['a fourth version component', 'v0.1.0.1-rc.1', 'not a release tag'],
    ['a second candidate component', 'v0.1.0-rc.1.2', 'not a release tag'],
    ['a missing candidate', 'v0.1.0-rc', 'not a release tag'],
    ['an abbreviated core version', 'v0.1-rc.1', 'not a release tag']
  ])('rejects %s, naming the input', (_case, tag, reason) => {
    expect(() => metadata(tag)).toThrow(tag)
    expect(() => metadata(tag)).toThrow(reason)
  })

  it('rejects a tag that is not a string, naming it', () => {
    expect(() => metadata(undefined)).toThrow('undefined is not a release tag')
    expect(() => metadata('')).toThrow('"" is not a release tag')
  })

  it.each([
    ['a short SHA', '3f2b1c9'],
    ['an abbreviated SHA', SHA.slice(0, 12)],
    ['an uppercase SHA', SHA.toUpperCase()],
    ['a SHA with a non-hex character', `${SHA.slice(0, 39)}z`],
    ['a SHA one character too long', `${SHA}a`],
    ['a SHA one character too short', SHA.slice(0, 39)]
  ])('rejects %s, naming the input', (_case, commit) => {
    expect(() => releaseMetadata('v0.1.0-rc.1', commit)).toThrow('is not a full commit SHA')
    expect(() => releaseMetadata('v0.1.0-rc.1', commit)).toThrow(commit)
  })

  it('rejects a missing commit, naming the input', () => {
    // Passed explicitly: a default parameter would turn `undefined` back into a valid SHA.
    expect(() => releaseMetadata('v0.1.0-rc.1', undefined)).toThrow('undefined is not a full commit SHA')
  })

  it('orders a later candidate above an earlier one on every numeric version', () => {
    const first = metadata('v0.1.0-rc.1')
    const second = metadata('v0.1.0-rc.2')
    for (const field of ['androidVersionCode', 'macBundleVersion', 'windowsFileVersion']) {
      expect(compare(first[field], second[field]), field).toBeLessThan(0)
    }
  })

  it('orders any candidate of a higher core version above every candidate of a lower one', () => {
    const pairs = [
      ['a patch bump', metadata('v0.1.0-rc.98'), metadata('v0.1.1-rc.1')],
      ['a minor bump', metadata('v0.1.99-rc.98'), metadata('v0.2.0-rc.1')],
      ['a major bump', metadata('v0.99.99-rc.98'), metadata('v1.0.0-rc.1')]
    ]
    for (const [name, lower, higher] of pairs) {
      for (const field of ['androidVersionCode', 'macBundleVersion', 'windowsFileVersion']) {
        expect(compare(lower[field], higher[field]), `${name}: ${field}`).toBeLessThan(0)
      }
    }
    expect(metadata('v0.1.0-rc.98').androidVersionCode).toBe(10098)
    expect(metadata('v0.1.1-rc.1').androidVersionCode).toBe(10101)
    expect(metadata('v0.1.99-rc.98').androidVersionCode).toBe(19998)
    expect(metadata('v0.2.0-rc.1').androidVersionCode).toBe(20001)
    expect(metadata('v0.99.99-rc.98').macBundleVersion).toBe('100.99.98')
    expect(metadata('v1.0.0-rc.1').macBundleVersion).toBe('101.0.1')
  })
})

describe('the CLI', () => {
  const failureOf = args => {
    try {
      execFileSync(process.execPath, [script, ...args], { encoding: 'utf8', stdio: 'pipe' })
    } catch (error) {
      return error
    }
  }

  it('prints the metadata JSON to stdout', () => {
    const output = execFileSync(process.execPath, [script, 'v0.1.0-rc.1', SHA], { encoding: 'utf8' })
    expect(JSON.parse(output)).toEqual(metadata('v0.1.0-rc.1'))
  })

  it('prints the message to stderr and exits non-zero for a bad tag', () => {
    const failure = failureOf(['v0.1.0', SHA])
    expect(failure?.status).toBe(1)
    expect(failure?.stdout).toBe('')
    expect(failure?.stderr).toContain('v0.1.0 is a stable tag')
  })

  it('names an empty tag rather than reporting the usage', () => {
    const failure = failureOf(['', SHA])
    expect(failure?.status).toBe(1)
    expect(failure?.stderr).toContain('"" is not a release tag')
  })

  it('prints the usage to stderr and exits non-zero without both arguments', () => {
    const failure = failureOf([])
    expect(failure?.status).toBe(1)
    expect(failure?.stderr).toContain('usage: release-metadata.mjs <tag> <commit>')
  })
})
