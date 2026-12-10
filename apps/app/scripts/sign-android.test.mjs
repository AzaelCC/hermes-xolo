import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { androidBuildTools } from './sign-android.mjs'

const script = fileURLToPath(new URL('./sign-android.mjs', import.meta.url))
const metadata = fileURLToPath(new URL('../test-fixtures/android-release-metadata.json', import.meta.url))
const credentialNames = [
  'ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD', 'ANDROID_SIGNING_CERT_SHA256'
]
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
const javaTool = name => process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', name) : name
const keytool = javaTool('keytool')

function sign(input, outDir, env) {
  return spawnSync(process.execPath, [script, '--', input, metadata, outDir], { env, encoding: 'utf8' })
}

it.each(credentialNames)('reports a missing %s before using Android tools', missing => {
  const env = { ...process.env }
  for (const name of credentialNames) env[name] = name === missing ? '' : 'present'
  const result = sign('unused.apk', 'unused', env)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain(`Missing ${missing}`)
})

function run(command, args, options = {}) {
  const result = spawnSync(command, args, options)
  if (result.status !== 0) throw new Error(`Fixture command failed: ${command}`)
  return result.stdout
}

/** A binary manifest and an ABI entry suffice for apksigner and aapt to inspect the APK. */
function fixtureApk(root, tools, androidJar, {
  appId = 'dev.xolo.app', version = '0.1.0-rc.1', code = 10001, arch = 'arm64-v8a'
} = {}) {
  const dir = mkdtempSync(join(root, 'fixture-'))
  writeFileSync(join(dir, 'AndroidManifest.xml'), `
    <manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${appId}"
        android:versionName="${version}" android:versionCode="${code}">
      <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="35" />
      <application android:label="Xolo" />
    </manifest>`)
  const lib = `lib/${arch}/libfixture.so`
  mkdirSync(join(dir, 'lib', arch), { recursive: true })
  writeFileSync(join(dir, lib), '')
  run(join(tools, 'aapt2'), ['link', '--manifest', 'AndroidManifest.xml', '-I', androidJar, '-o', 'unsigned.apk'], { cwd: dir })
  run(javaTool('jar'), ['--update', '--no-manifest', '--file', 'unsigned.apk', lib], { cwd: dir })
  return join(dir, 'unsigned.apk')
}

function makeKey(root, env, subject) {
  const keystore = join(root, `${env.ANDROID_KEY_ALIAS}.jks`)
  const keyArgs = [
    '-keystore', keystore, '-alias', env.ANDROID_KEY_ALIAS,
    '-storetype', 'JKS', '-storepass:env', 'ANDROID_KEYSTORE_PASSWORD'
  ]
  run(keytool, [
    '-genkeypair', ...keyArgs, '-keypass:env', 'ANDROID_KEY_PASSWORD', '-keyalg', 'RSA',
    '-keysize', '2048', '-validity', '1', '-dname', subject
  ], { env })
  const certificate = run(keytool, ['-exportcert', ...keyArgs], { env })
  return {
    ...env,
    ANDROID_KEYSTORE_BASE64: readFileSync(keystore).toString('base64'),
    ANDROID_SIGNING_CERT_SHA256: createHash('sha256').update(certificate).digest('hex')
  }
}

describe.skipIf(!sdk || process.platform === 'win32' || spawnSync(keytool, ['-help']).status !== 0)(
  'sign:android with the Android SDK and disposable keys', { timeout: 20000 }, () => {
    let root, temp, tools, androidJar, input, env
    beforeAll(() => {
      root = mkdtempSync(join(tmpdir(), 'xolo-apk-test-'))
      temp = mkdirSync(join(root, 'temp'), { recursive: true })
      tools = androidBuildTools(sdk)
      const platforms = join(sdk, 'platforms')
      androidJar = readdirSync(platforms).map(dir => join(platforms, dir, 'android.jar')).find(file => existsSync(file))
      if (!androidJar) throw new Error('An Android SDK platform is required for the signing tests')

      const testEnv = {
        ...process.env,
        TMPDIR: temp,
        ANDROID_KEY_ALIAS: randomBytes(12).toString('hex'),
        ANDROID_KEYSTORE_PASSWORD: randomBytes(16).toString('hex'),
        ANDROID_KEY_PASSWORD: randomBytes(16).toString('hex')
      }
      env = makeKey(root, testEnv, 'CN=Xolo Disposable Test')
      input = fixtureApk(root, tools, androidJar)
    }, 15000)

    afterAll(() => {
      if (root) rmSync(root, { recursive: true, force: true })
    })

    function runSigning(apk, credentials = env) {
      const out = mkdtempSync(join(root, 'out-'))
      const result = sign(apk, out, credentials)
      expect(readdirSync(temp)).toEqual([])
      for (const name of credentialNames) {
        const value = credentials[name]
        expect(result.stdout.includes(value) || result.stderr.includes(value), `leaked ${name}`).toBe(false)
      }
      return { out, result }
    }

    function expectFailure(apk, message, credentials = env) {
      const { out, result } = runSigning(apk, credentials)
      expect(result.status).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain(message)
      expect(readdirSync(out)).toEqual([])
    }

    it('writes only the verified and aligned release APK and reports the minimum SDK', () => {
      const { out, result } = runSigning(input)
      const name = 'xolo-0.1.0-rc.1-android-arm64-v8a.apk'
      expect(result.stderr).toBe('')
      expect(result.status).toBe(0)
      expect(result.stdout).toBe('min_sdk=24\n')
      expect(readdirSync(out)).toEqual([name])
      const apk = join(out, name)
      run(join(tools, 'zipalign'), ['-c', '-P', '16', '4', apk])
      const certs = run(join(tools, 'apksigner'), ['verify', '--print-certs', apk], { encoding: 'utf8' })
      expect(certs).toContain(`certificate SHA-256 digest: ${env.ANDROID_SIGNING_CERT_SHA256}`)
    })

    it('removes the keystore and staged files when apksigner fails', () => {
      expectFailure(input, 'Sign APK with apksigner failed', {
        ...env, ANDROID_KEY_PASSWORD: randomBytes(16).toString('hex')
      })
    })

    it('removes the keystore when signing is interrupted', () => {
      const sdkDir = join(root, 'interrupt-sdk')
      const toolsDir = join(sdkDir, 'build-tools', '37.0.0')
      mkdirSync(toolsDir, { recursive: true })
      for (const name of ['aapt2', 'zipalign']) symlinkSync(join(tools, name), join(toolsDir, name))
      writeFileSync(join(toolsDir, 'apksigner'), `#!/bin/sh
if [ "$1" = sign ]; then
  exec "$XOLO_TEST_NODE" -e '
    // Stay alive until the parent forwards the cancellation. Bound a failed test.
    setTimeout(() => process.exit(1), 5000)
    process.kill(process.ppid, "SIGTERM")
  '
fi
exec "$XOLO_TEST_APKSIGNER" "$@"
`, { mode: 0o700 })

      expectFailure(input, 'APK signing interrupted by SIGTERM', {
        ...env, ANDROID_HOME: sdkDir, XOLO_TEST_NODE: process.execPath,
        XOLO_TEST_APKSIGNER: join(tools, 'apksigner')
      })
    })

    it('rejects a certificate fingerprint mismatch', () => {
      expectFailure(input, 'certificate fingerprint does not match', {
        ...env, ANDROID_SIGNING_CERT_SHA256: '0'.repeat(64)
      })
    })

    it.each([
      [{ appId: 'dev.xolo.other' }, 'application ID'],
      [{ version: '0.1.0-rc.2' }, 'version name'],
      [{ code: 10002 }, 'version code'],
      [{ arch: 'x86_64' }, 'ABI']
    ])('rejects signed APK metadata that differs from the release (%j)', (overrides, message) => {
      expectFailure(fixtureApk(root, tools, androidJar, overrides), message)
    })

    it('rejects a debug key even when its fingerprint matches and rejects an already signed input', () => {
      const debugAlias = randomBytes(12).toString('hex')
      const debug = makeKey(root, { ...env, ANDROID_KEY_ALIAS: debugAlias }, 'CN=Android Debug,O=Android,C=US')
      expectFailure(input, 'uses an Android debug signing certificate', debug)

      const signed = join(root, 'debug.apk')
      run(join(tools, 'apksigner'), [
        'sign', '--ks', join(root, `${debugAlias}.jks`), '--ks-key-alias', debugAlias,
        '--ks-pass', 'env:ANDROID_KEYSTORE_PASSWORD', '--key-pass', 'env:ANDROID_KEY_PASSWORD',
        '--out', signed, input
      ], { env: debug })
      expectFailure(signed, 'Input APK is already signed')
    })
  }
)
