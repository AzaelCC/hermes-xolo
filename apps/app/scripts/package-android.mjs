import { spawnSync } from 'node:child_process'
import console from 'node:console'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { readAndroidReleaseMetadata } from './android-release-metadata.mjs'

const appDir = resolve(import.meta.dirname, '..')
const androidDir = resolve(appDir, 'android')
const apkDir = resolve(androidDir, 'app/build/outputs/apk/release')
const apkName = 'app-release-unsigned.apk'

function run(command, args, cwd, env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`${command} failed (${result.error?.code ?? result.signal ?? result.status})`)
}

try {
  const [metadataFile, ...extra] = process.argv.slice(process.argv[2] === '--' ? 3 : 2)
  if (!metadataFile || extra.length) throw new Error('usage: package:android -- <metadata-file>')
  const metadataPath = resolve(process.env.INIT_CWD || process.cwd(), metadataFile)
  readAndroidReleaseMetadata(metadataPath)

  const env = { ...process.env, CI: '1', XOLO_RELEASE_METADATA: metadataPath }
  run('expo', ['prebuild', '--platform', 'android', '--clean', '--no-install'], appDir, env)
  run('./gradlew', [':app:assembleRelease', '--no-build-cache', '-PreactNativeArchitectures=arm64-v8a'], androidDir, env)

  const apks = readdirSync(apkDir).filter(file => file.endsWith('.apk'))
  if (apks.length !== 1 || apks[0] !== apkName) {
    throw new Error(`Expected one unsigned Android release APK at ${resolve(apkDir, apkName)}`)
  }
  console.log(resolve(apkDir, apkName))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
