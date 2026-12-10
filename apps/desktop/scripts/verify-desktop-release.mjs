import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readlinkSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { extractFile, listPackage, statFile } from '@electron/asar'
import { debDependencies } from '../packaging/electron-builder.mjs'
import { checkFields } from './desktop-release.mjs'

function inspect(command, args, options) {
  return execFileSync(command, args, { encoding: 'utf8', ...options }).trim()
}

function checkAppArchive(archive, metadata) {
  const manifest = JSON.parse(extractFile(archive, 'package.json').toString('utf8'))
  checkFields(archive, manifest, { version: metadata.version, main: 'build/main.cjs' })
  const entries = listPackage(archive).map(entry => entry.replaceAll('\\', '/'))
  if (entries.includes('/node_modules')) throw new Error(`${archive}: unexpected node_modules`)
  const webScript = entries.some(entry => entry.startsWith('/build/web/_expo/') && entry.endsWith('.js'))
  if (!webScript) throw new Error(`${archive}: missing exported web scripts`)
  for (const file of ['build/main.cjs', 'build/preload.cjs', 'build/web/index.html', 'LICENSE', 'NOTICE']) {
    if (!statFile(archive, join(...file.split('/'))).size) throw new Error(`${archive}: missing or empty ${file}`)
  }
}

function verifyMac(artifact, work, metadata) {
  const mount = join(work, 'mounted')
  mkdirSync(mount)
  inspect('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, artifact])
  try {
    const contents = join(mount, 'Xolo.app', 'Contents')
    const bundle = join(contents, 'Info.plist')
    const plist = key => inspect('plutil', ['-extract', key, 'raw', '-o', '-', bundle])
    checkFields(artifact, {
      CFBundleShortVersionString: plist('CFBundleShortVersionString'),
      CFBundleVersion: plist('CFBundleVersion'),
      architecture: inspect('lipo', ['-archs', join(contents, 'MacOS', 'Xolo')]),
      applicationsLink: readlinkSync(join(mount, 'Applications'))
    }, {
      CFBundleShortVersionString: metadata.macShortVersion,
      CFBundleVersion: metadata.macBundleVersion,
      architecture: 'arm64',
      applicationsLink: '/Applications'
    })
    checkAppArchive(join(contents, 'Resources', 'app.asar'), metadata)
    inspect('codesign', ['--verify', '--deep', '--strict', join(mount, 'Xolo.app')])
  } finally {
    inspect('hdiutil', ['detach', mount])
  }
}

function windowsVersion(exe) {
  // Read the fixed numeric fields of the version resource, independent of the locale.
  return inspect('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    '$v = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:XOLO_VERIFY_EXE); ' +
      '"{0}.{1}.{2}.{3}" -f $v.FileMajorPart,$v.FileMinorPart,$v.FileBuildPart,$v.FilePrivatePart'
  ], { env: { ...process.env, XOLO_VERIFY_EXE: exe } })
}

function windowsMachine(executable) {
  const fd = openSync(executable, 'r')
  try {
    const dosHeader = Buffer.alloc(64)
    const peHeader = Buffer.alloc(6)
    if (readSync(fd, dosHeader, 0, dosHeader.length, 0) !== dosHeader.length ||
        dosHeader.toString('ascii', 0, 2) !== 'MZ' ||
        readSync(fd, peHeader, 0, peHeader.length, dosHeader.readUInt32LE(60)) !== peHeader.length ||
        peHeader.readUInt32LE(0) !== 0x4550) {
      throw new Error(`${executable}: invalid PE executable`)
    }
    return `0x${peHeader.readUInt16LE(4).toString(16)}`
  } finally {
    closeSync(fd)
  }
}

function verifyWindows(artifact, work, metadata) {
  checkFields(artifact, { fileVersion: windowsVersion(artifact) }, { fileVersion: metadata.windowsFileVersion })
  const installed7zip = join(process.env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe')
  const sevenZip = existsSync(installed7zip) ? installed7zip : '7z.exe'
  // A 32-bit NSIS bootstrapper wraps the x64 app. Read the payload without running the installer.
  const payloadName = 'app-64.7z'
  inspect(sevenZip, ['e', artifact, '-r', '-y', `-o${work}`, payloadName])
  const app = join(work, 'windows-app')
  inspect(sevenZip, ['x', join(work, payloadName), '-y', `-o${app}`, 'Xolo.exe', 'resources/app.asar'])
  const executable = join(app, 'Xolo.exe')
  checkFields(executable, {
    fileVersion: windowsVersion(executable),
    machine: windowsMachine(executable)
  }, { fileVersion: metadata.windowsFileVersion, machine: '0x8664' })
  checkAppArchive(join(app, 'resources', 'app.asar'), metadata)
}

function verifyLinux(artifact, work, metadata) {
  const field = name => inspect('dpkg-deb', ['--field', artifact, name])
  checkFields(artifact, {
    Package: field('Package'), Version: field('Version'), Architecture: field('Architecture')
  }, { Package: 'xolo', Version: metadata.debVersion, Architecture: 'amd64' })
  const depends = field('Depends').split(',').map(dependency => dependency.trim())
  const missing = debDependencies.filter(dependency => !depends.includes(dependency))
  if (missing.length > 0) throw new Error(`${artifact}: missing dependencies ${missing.join(', ')}`)
  const extracted = join(work, 'deb-root')
  inspect('dpkg-deb', ['--extract', artifact, extracted])
  const app = join(extracted, 'opt', 'Xolo')
  const executable = join(app, 'xolo')
  if (!/^ELF 64-bit LSB.*x86-64/.test(inspect('file', ['-b', executable]))) {
    throw new Error(`${artifact}: expected x86-64 Linux executable`)
  }
  // electron-builder ships the profile with the app. Its post-install script loads it into AppArmor.
  for (const file of ['opt/Xolo/resources/apparmor-profile', 'usr/share/applications/dev.xolo.app.desktop']) {
    if (!statSync(join(extracted, file)).size) throw new Error(`${artifact}: empty ${file}`)
  }
  checkAppArchive(join(app, 'resources', 'app.asar'), metadata)
}

export const verifyDesktopRelease = {
  'macos-arm64': verifyMac,
  'windows-x64': verifyWindows,
  'linux-x64': verifyLinux
}
