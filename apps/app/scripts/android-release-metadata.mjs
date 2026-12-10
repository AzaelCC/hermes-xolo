import { readFileSync } from 'node:fs'

/** Read the Android fields produced by scripts/release-metadata.mjs. */
export function readAndroidReleaseMetadata(file) {
  let metadata
  try {
    metadata = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new Error(`Cannot read release metadata as JSON from ${file}`)
  }

  // The metadata producer validates the release tag. This shape check protects the APK filename.
  if (typeof metadata?.version !== 'string' || !/^\d{1,2}\.\d{1,2}\.\d{1,2}-rc\.\d{1,2}$/.test(metadata.version)) {
    throw new Error(`Invalid version in release metadata at ${file}`)
  }
  if (!Number.isInteger(metadata.androidVersionCode) ||
      metadata.androidVersionCode < 1 || metadata.androidVersionCode > 99999998) {
    throw new Error(`Invalid androidVersionCode in release metadata at ${file}`)
  }
  return { version: metadata.version, androidVersionCode: metadata.androidVersionCode }
}
