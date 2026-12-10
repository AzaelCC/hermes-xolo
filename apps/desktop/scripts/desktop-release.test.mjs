import { describe, expect, it } from 'vitest'
import { releaseMetadata } from '../../../scripts/release-metadata.mjs'
import { assetName, checkFields, checkReleaseFiles, stagedManifest, validateMetadata } from './desktop-release.mjs'

const metadata = releaseMetadata('v0.1.0-rc.7', 'b'.repeat(40))

describe('desktop release staging', () => {
  it('stages a minimal Electron manifest at the tag version', () => {
    expect(stagedManifest(metadata)).toEqual({
      name: 'xolo',
      productName: 'Xolo',
      desktopName: 'dev.xolo.app.desktop',
      version: '0.1.0-rc.7',
      main: 'build/main.cjs',
      description: 'A desktop client for Hermes Agent',
      homepage: 'https://github.com/AzaelCC/hermes-xolo',
      license: 'MIT'
    })
  })

  it.each([
    ['macos-arm64', 'xolo-0.1.0-rc.7-macos-arm64.dmg'],
    ['windows-x64', 'xolo-0.1.0-rc.7-windows-x64-setup.exe'],
    ['linux-x64', 'xolo-0.1.0-rc.7-linux-amd64.deb']
  ])('names the %s asset', (target, expected) => {
    expect(assetName(target, metadata.version)).toBe(expected)
  })

  it('requires one installer and rejects an updater file or a missing installer', () => {
    const name = assetName('windows-x64', metadata.version)
    expect(() => checkReleaseFiles([name], name)).not.toThrow()
    expect(() => checkReleaseFiles([name, 'latest.yml'], name)).toThrow('latest.yml')
    expect(() => checkReleaseFiles([], name)).toThrow('found nothing')
  })
})

describe('desktop release metadata', () => {
  it('accepts the generated metadata', () => {
    expect(validateMetadata(metadata)).toBe(metadata)
  })

  it.each(['version', 'macShortVersion', 'macBundleVersion', 'windowsFileVersion', 'debVersion'])(
    'rejects %s if it disagrees with the tag',
    field => expect(() => validateMetadata({ ...metadata, [field]: '0.0.0' })).toThrow(field)
  )

  it.each([
    ['CFBundleShortVersionString', '0.1.0'],
    ['CFBundleVersion', '2.0.7'],
    ['fileVersion', '0.1.0.7'],
    ['Version', '0.1.0~rc.7'],
    ['Architecture', 'amd64'],
    ['machine', '0x8664']
  ])('requires exact final package field %s', (field, expected) => {
    expect(() => checkFields('installer', { [field]: expected }, { [field]: expected })).not.toThrow()
    expect(() => checkFields('installer', { [field]: 'wrong' }, { [field]: expected })).toThrow(
      `installer: expected ${field} ${expected}, got wrong`
    )
    expect(() => checkFields('installer', {}, { [field]: expected })).toThrow('got nothing')
  })
})
