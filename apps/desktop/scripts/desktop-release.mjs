import { releaseMetadata } from '../../../scripts/release-metadata.mjs'

export const targets = {
  'macos-arm64': {
    platform: 'darwin', arch: 'arm64', args: ['--mac', 'dmg', '--arm64'], unpacked: 'mac-arm64', icons: '.icon-icns'
  },
  'windows-x64': {
    platform: 'win32', arch: 'x64', args: ['--win', 'nsis', '--x64'], unpacked: 'win-unpacked', icons: '.icon-ico'
  },
  'linux-x64': {
    platform: 'linux', arch: 'x64', args: ['--linux', 'deb', '--x64'], unpacked: 'linux-unpacked', icons: '.icon-set'
  }
}

export function validateMetadata(metadata) {
  const expected = releaseMetadata(metadata?.tag, metadata?.commit)
  checkFields('Release metadata', metadata, {
    version: expected.version,
    macShortVersion: expected.macShortVersion,
    macBundleVersion: expected.macBundleVersion,
    windowsFileVersion: expected.windowsFileVersion,
    debVersion: expected.debVersion
  })
  return metadata
}

export function stagedManifest(metadata) {
  return {
    name: 'xolo',
    productName: 'Xolo',
    desktopName: 'dev.xolo.app.desktop',
    version: metadata.version,
    main: 'build/main.cjs',
    description: 'A desktop client for Hermes Agent',
    homepage: 'https://github.com/AzaelCC/hermes-xolo',
    license: 'MIT'
  }
}

export function assetName(target, version) {
  switch (target) {
    case 'macos-arm64': return `xolo-${version}-macos-arm64.dmg`
    case 'windows-x64': return `xolo-${version}-windows-x64-setup.exe`
    case 'linux-x64': return `xolo-${version}-linux-amd64.deb`
    default: throw new Error(`Unknown desktop target: ${target}`)
  }
}

export function checkFields(source, actual, expected) {
  for (const [field, value] of Object.entries(expected)) {
    if (actual[field] !== value) {
      throw new Error(`${source}: expected ${field} ${value}, got ${actual[field] ?? 'nothing'}`)
    }
  }
}

export function checkReleaseFiles(files, expectedFile) {
  if (files.length !== 1 || files[0] !== expectedFile) {
    throw new Error(`Expected only ${expectedFile}, found ${files.join(', ') || 'nothing'}`)
  }
}
