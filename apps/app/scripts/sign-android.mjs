import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import console from 'node:console'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { readAndroidReleaseMetadata } from './android-release-metadata.mjs'

const applicationId = 'dev.xolo.app'
const abi = 'arm64-v8a'

export function androidBuildTools(sdk) {
  if (!sdk) throw new Error('Set ANDROID_HOME or ANDROID_SDK_ROOT to the Android SDK directory')
  const root = join(sdk, 'build-tools')
  const versions = existsSync(root) ? readdirSync(root).filter(name => /^\d+\.\d+\.\d+$/.test(name)) : []
  versions.sort((left, right) => right.localeCompare(left, 'en', { numeric: true }))
  const dir = versions.map(version => join(root, version))
    .find(candidate => ['aapt2', 'apksigner', 'zipalign'].every(tool => existsSync(join(candidate, tool))))
  if (!dir) throw new Error('Android SDK build-tools must provide aapt2, apksigner and zipalign')
  return dir
}

function checkApkMetadata(tool, apk, metadata) {
  const badging = tool('aapt2', ['dump', 'badging', apk], 'Read signed APK metadata')
  const packageLine = badging.match(/^package: (.+)$/m)?.[1] ?? ''
  if (packageLine.match(/\bname='([^']*)'/)?.[1] !== applicationId) {
    throw new Error(`APK application ID must be ${applicationId}`)
  }
  if (packageLine.match(/\bversionName='([^']*)'/)?.[1] !== metadata.version) {
    throw new Error('APK version name does not match release metadata')
  }
  if (packageLine.match(/\bversionCode='([^']*)'/)?.[1] !== String(metadata.androidVersionCode)) {
    throw new Error('APK version code does not match release metadata')
  }
  if (badging.match(/^native-code: (.+)$/m)?.[1]?.trim() !== `'${abi}'`) {
    throw new Error(`APK ABI must be ${abi} only`)
  }
  const minSdk = badging.match(/^(?:minSdkVersion|sdkVersion):'([1-9]\d*)'$/m)?.[1]
  if (!minSdk) throw new Error('Cannot read the minimum Android SDK from the signed APK')
  return minSdk
}

async function signWithKeystore(apksigner, { key, alias, env, aligned, signed }) {
  const keyDir = mkdtempSync(join(tmpdir(), 'xolo-android-sign-'))
  let signer
  let interruptedBy
  // Forward cancellation and wait for the signer to close before removing the keystore.
  const interrupt = signal => {
    interruptedBy ??= signal
    signer?.kill(signal)
  }
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  try {
    const keystore = join(keyDir, 'release.keystore')
    writeFileSync(keystore, key, { mode: 0o600, flag: 'wx' })
    // apksigner diagnostics can include credentials.
    signer = spawn(apksigner, [
      'sign', '--ks', keystore, '--ks-key-alias', alias,
      '--ks-pass', 'env:ANDROID_KEYSTORE_PASSWORD', '--key-pass', 'env:ANDROID_KEY_PASSWORD',
      '--v4-signing-enabled', 'false', '--out', signed, aligned
    ], { env, stdio: 'ignore' })

    const [status, signal] = await once(signer, 'close').catch(error => [null, error.code])
    if (interruptedBy) throw new Error(`APK signing interrupted by ${interruptedBy}`)
    if (status !== 0) throw new Error(`Sign APK with apksigner failed (${signal ?? status})`)
  } finally {
    rmSync(keyDir, { recursive: true, force: true })
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  }
}

async function signApk(input, metadata, outputDir) {
  const {
    ANDROID_KEYSTORE_BASE64,
    ANDROID_KEYSTORE_PASSWORD,
    ANDROID_KEY_ALIAS,
    ANDROID_KEY_PASSWORD,
    ANDROID_SIGNING_CERT_SHA256,
    ...toolEnv
  } = process.env
  for (const [name, value] of Object.entries({
    ANDROID_KEYSTORE_BASE64,
    ANDROID_KEYSTORE_PASSWORD,
    ANDROID_KEY_ALIAS,
    ANDROID_KEY_PASSWORD,
    ANDROID_SIGNING_CERT_SHA256
  })) {
    if (!value) throw new Error(`Missing ${name}`)
  }

  const fingerprint = ANDROID_SIGNING_CERT_SHA256.replaceAll(':', '').toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) {
    throw new Error('ANDROID_SIGNING_CERT_SHA256 must contain a SHA-256 fingerprint')
  }
  const encodedKey = ANDROID_KEYSTORE_BASE64.replace(/\s/g, '')
  const key = Buffer.from(encodedKey, 'base64')
  if (key.length === 0 || key.toString('base64') !== encodedKey) {
    throw new Error('ANDROID_KEYSTORE_BASE64 must contain a base64-encoded keystore')
  }

  const tools = androidBuildTools(toolEnv.ANDROID_HOME || toolEnv.ANDROID_SDK_ROOT)
  function run(name, args) {
    return spawnSync(join(tools, name), args, { env: toolEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  }
  function tool(name, args, stage) {
    const result = run(name, args)
    if (result.status !== 0) throw new Error(`${stage} failed (${result.error?.code ?? result.signal ?? result.status})`)
    return result.stdout
  }

  const verification = run('apksigner', ['verify', '--print-certs', input])
  if (verification.status === 0) throw new Error('Input APK is already signed, including debug signing. Supply an unsigned APK')
  // An unsigned APK has no signature in any scheme. Fail closed for damaged APKs or tool errors.
  if (verification.status !== 1 || !/^ERROR: Missing META-INF\/MANIFEST\.MF$/m.test(verification.stderr ?? '')) {
    throw new Error('Cannot verify that the input APK is unsigned')
  }

  mkdirSync(outputDir, { recursive: true })
  const staging = mkdtempSync(join(outputDir, '.xolo-android-'))
  try {
    const aligned = join(staging, 'aligned.apk')
    const signed = join(staging, 'signed.apk')
    tool('zipalign', ['-P', '16', '4', input, aligned], 'Align unsigned APK')

    await signWithKeystore(join(tools, 'apksigner'), {
      key, alias: ANDROID_KEY_ALIAS, aligned, signed,
      env: { ...toolEnv, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_PASSWORD }
    })

    const certs = tool('apksigner', ['verify', '--print-certs', signed], 'Verify signed APK')
    // Build Tools 37 prefixes these fields with the signature scheme instead of a signer number.
    if (/^[^\r\n]+ certificate DN: .*\bCN=Android Debug(?:,|\r?$)/mi.test(certs)) {
      throw new Error('Signed APK uses an Android debug signing certificate')
    }
    const digests = [...certs.matchAll(/^[^\r\n]+ certificate SHA-256 digest: ([a-f0-9]{64})\r?$/gmi)]
    if (digests.length !== 1 || digests[0][1].toLowerCase() !== fingerprint) {
      throw new Error('APK signing certificate fingerprint does not match ANDROID_SIGNING_CERT_SHA256')
    }
    tool('zipalign', ['-c', '-P', '16', '4', signed], 'Check signed APK alignment')
    const minSdk = checkApkMetadata(tool, signed, metadata)
    renameSync(signed, join(outputDir, `xolo-${metadata.version}-android-${abi}.apk`))
    return minSdk
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [input, metadataFile, outputDir, ...extra] = process.argv.slice(process.argv[2] === '--' ? 3 : 2)
    if (!input || !metadataFile || !outputDir || extra.length) {
      throw new Error('usage: sign:android -- <unsigned-apk> <metadata-file> <out-dir>')
    }
    const invocationDir = process.env.INIT_CWD || process.cwd()
    const metadata = readAndroidReleaseMetadata(resolve(invocationDir, metadataFile))
    const minSdk = await signApk(resolve(invocationDir, input), metadata, resolve(invocationDir, outputDir))
    console.log(`min_sdk=${minSdk}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
