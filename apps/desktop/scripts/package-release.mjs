import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { builderConfig } from '../packaging/electron-builder.mjs'
import { assetName, checkReleaseFiles, stagedManifest, targets, validateMetadata } from './desktop-release.mjs'
import { verifyDesktopRelease } from './verify-desktop-release.mjs'

const desktop = resolve(import.meta.dirname, '..')
const root = resolve(desktop, '../..')
const build = join(desktop, 'build')
const dist = join(desktop, 'dist')
const release = join(dist, 'release')
const work = join(dist, 'packaging')

function run(command, args, { cwd = desktop, env = process.env } = {}) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.error?.code ?? result.signal ?? result.status})`)
}

function runScript(name) {
  const env = { ...process.env, CI: '1' }
  delete env.EXPO_PUBLIC_XOLO_DEMO
  // Only these fixed script names go through the Windows .cmd shim.
  if (process.platform === 'win32') run('cmd.exe', ['/d', '/c', 'pnpm', 'run', name], { env })
  else run('pnpm', ['run', name], { env })
}

function stageApp(stage, metadata) {
  for (const file of ['main.cjs', 'preload.cjs', 'web/index.html']) {
    if (!statSync(join(build, file)).size) throw new Error(`Empty desktop bundle file: ${file}`)
  }
  cpSync(build, join(stage, 'build'), { recursive: true })
  for (const file of ['LICENSE', 'NOTICE']) cpSync(join(root, file), join(stage, file))
  writeFileSync(join(stage, 'package.json'), JSON.stringify(stagedManifest(metadata), null, 2) + '\n')
}

function packageRelease(target, metadataPath) {
  const spec = Object.hasOwn(targets, target) && targets[target]
  if (!spec) throw new Error(`Unknown desktop target: ${target}`)
  if (process.platform !== spec.platform || process.arch !== spec.arch) {
    throw new Error(`${target} requires ${spec.platform}/${spec.arch}, got ${process.platform}/${process.arch}`)
  }
  const metadata = validateMetadata(JSON.parse(readFileSync(metadataPath, 'utf8')))
  const filename = assetName(target, metadata.version)
  mkdirSync(dist, { recursive: true })
  // The web and main builds share build/. Claim this checkout's build directory for this run.
  try {
    mkdirSync(work)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error(`Desktop packaging directory is in use: ${work}. If no build is running, remove it and retry.`, { cause: error })
  }
  let stage
  try {
    mkdirSync(release, { recursive: true })
    const current = readdirSync(release)
    if (current.length) checkReleaseFiles(current, filename)
    rmSync(build, { recursive: true, force: true })
    runScript('web')
    runScript('build')

    // Keep electron-builder's project outside the pnpm workspace so its dependency discovery
    // cannot fall back to copying the workspace dependencies already bundled by esbuild.
    stage = mkdtempSync(join(tmpdir(), 'xolo-desktop-'))
    const output = join(work, 'output')
    stageApp(stage, metadata)
    const { devDependencies } = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'))
    const config = builderConfig({
      target, stage, output, metadata, artifactName: filename, electronVersion: devDependencies.electron
    })
    const configPath = join(work, 'electron-builder.json')
    writeFileSync(configPath, JSON.stringify(config))
    const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' }
    // electron-builder can otherwise append a CI build number to the Debian version.
    for (const variable of ['BUILD_NUMBER', 'TRAVIS_BUILD_NUMBER', 'APPVEYOR_BUILD_NUMBER',
      'CIRCLE_BUILD_NUM', 'BUILD_BUILDNUMBER', 'CI_PIPELINE_IID']) delete env[variable]
    // Ignore ambient signing settings for packages built without signing credentials.
    for (const variable of ['CSC_LINK', 'WIN_CSC_LINK', 'CSC_NAME']) delete env[variable]
    const cli = fileURLToPath(import.meta.resolve('electron-builder/cli.js'))
    run(process.execPath, [cli, ...spec.args, '--config', configPath, '--publish', 'never'], { cwd: stage, env })

    // electron-builder writes the unpacked app, converted icons and diagnostics alongside the installer.
    // Everything else is a release output and must be exactly the requested asset.
    const files = readdirSync(output, { withFileTypes: true }).filter(entry =>
      !(entry.isDirectory() && [spec.unpacked, spec.icons].includes(entry.name)) &&
      !(entry.isFile() && ['builder-effective-config.yaml', 'builder-debug.yml'].includes(entry.name))
    )
    checkReleaseFiles(files.map(entry => entry.name), filename)
    if (!files[0].isFile()) throw new Error(`Expected a regular installer file: ${filename}`)
    const artifact = join(output, filename)
    // Keep the mounted DMG's Applications link outside test and source discovery in the repo.
    verifyDesktopRelease[target](artifact, stage, metadata)
    const destination = join(release, filename)
    renameSync(artifact, destination)
    checkReleaseFiles(readdirSync(release), filename)
    console.log(destination)
  } finally {
    rmSync(work, { recursive: true, force: true })
    if (stage) rmSync(stage, { recursive: true, force: true })
  }
}

try {
  const [target, metadataFile, ...extra] = process.argv.slice(process.argv[2] === '--' ? 3 : 2)
  if (!target || !metadataFile || extra.length) {
    throw new Error('usage: package:release -- <macos-arm64|windows-x64|linux-x64> <metadata-file>')
  }
  packageRelease(target, resolve(process.env.INIT_CWD || process.cwd(), metadataFile))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
