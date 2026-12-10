// Validates a release tag and prints the version metadata of design 0009 §3 as JSON.
//
//   node scripts/release-metadata.mjs v0.1.0-rc.1 <full commit SHA>
//
// The release workflow's `prepare` job writes the output to release-metadata.json, so every package
// job and the publish job version their build from the tag instead of recomputing it. The tag is
// vMAJOR.MINOR.PATCH-rc.N: canonical decimals (no leading zeroes), each component 0 to 99 and the
// candidate 1 to 98. Stable tags and malformed or out-of-range tags are rejected. The commit is
// the full 40-character lowercase hex SHA peeled from the tag.
//
// Errors name the input that failed: the pure function throws, and the CLI prints the message to
// stderr and exits non-zero.

import { fileURLToPath } from 'node:url'

const STABLE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/
const PRE_RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)-rc\.(\d+)$/
const FULL_SHA = /^[0-9a-f]{40}$/
const MAX_COMPONENT = 99
const MAX_CANDIDATE = 98

/** Names an input in an error, quoting it only when it would otherwise read as nothing. */
const named = value => (typeof value === 'string' && value !== '' ? value : (JSON.stringify(value) ?? String(value)))

function parseTag(tag) {
  if (typeof tag !== 'string') throw new Error(`${named(tag)} is not a release tag; expected vMAJOR.MINOR.PATCH-rc.N`)
  if (STABLE_TAG.test(tag)) {
    throw new Error(`${tag} is a stable tag; every release is a pre-release of the form vMAJOR.MINOR.PATCH-rc.N`)
  }
  const match = PRE_RELEASE_TAG.exec(tag)
  if (!match) throw new Error(`${named(tag)} is not a release tag; expected vMAJOR.MINOR.PATCH-rc.N`)
  const [major, minor, patch, candidate] = match.slice(1)
  const nonCanonical = [major, minor, patch, candidate].find(part => /^0\d/.test(part))
  if (nonCanonical !== undefined) {
    throw new Error(`${tag} has the non-canonical number ${nonCanonical}; write decimals without leading zeroes`)
  }
  for (const [name, part] of [
    ['major', major],
    ['minor', minor],
    ['patch', patch]
  ]) {
    // After the leading-zero check a canonical number with three digits is above 99, however long it is.
    if (part.length > 2) throw new Error(`${tag} has ${name} ${part} above ${MAX_COMPONENT}`)
  }
  if (candidate === '0' || candidate.length > 2 || Number(candidate) > MAX_CANDIDATE) {
    throw new Error(`${tag} has candidate ${candidate}; the candidate number is 1 to ${MAX_CANDIDATE}`)
  }
  return { major: Number(major), minor: Number(minor), patch: Number(patch), candidate: Number(candidate) }
}

/**
 * The release metadata of design 0009 §3, plus the DEB package version of the same section.
 * Throws an error naming the input when the tag or the commit is not a valid release input.
 * @param {string} tag a tag such as `v0.1.0-rc.1`
 * @param {string} commit the full 40-character lowercase hex SHA the tag resolves to
 */
export function releaseMetadata(tag, commit) {
  const { major, minor, patch, candidate } = parseTag(tag)
  if (typeof commit !== 'string' || !FULL_SHA.test(commit)) {
    throw new Error(`${named(commit)} is not a full commit SHA; expected 40 lowercase hexadecimal characters`)
  }
  const shortVersion = `${major}.${minor}.${patch}`
  return {
    tag,
    commit,
    version: `${shortVersion}-rc.${candidate}`,
    // N in the last two digits, 99 reserved for a later stable build of the same core version.
    androidVersionCode: ((major * 100 + minor) * 100 + patch) * 100 + candidate,
    macShortVersion: shortVersion,
    // A numeric build version that rises with the core version and then the candidate.
    macBundleVersion: `${major * 100 + minor + 1}.${patch}.${candidate}`,
    windowsFileVersion: `${major}.${minor}.${patch}.${candidate}`,
    // Sorts below a later stable package of the same core version.
    debVersion: `${shortVersion}~rc.${candidate}`
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [tag, commit, ...extra] = process.argv.slice(2)
  try {
    if (tag === undefined || commit === undefined || extra.length > 0) {
      throw new Error('usage: release-metadata.mjs <tag> <commit>')
    }
    console.log(JSON.stringify(releaseMetadata(tag, commit), null, 2))
  } catch (error) {
    if (!(error instanceof Error)) throw error
    console.error(error.message)
    process.exitCode = 1
  }
}
