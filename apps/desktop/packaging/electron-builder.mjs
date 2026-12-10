import { join } from 'node:path'

export function builderConfig({ stage, output, metadata, artifactName, electronVersion }) {
  const icon = join(import.meta.dirname, '../assets/icon.png')
  return {
    appId: 'dev.xolo.app',
    productName: 'Xolo',
    electronVersion,
    directories: { app: stage, output },
    files: ['package.json', 'build/**', 'LICENSE', 'NOTICE'],
    asar: true,
    npmRebuild: false,
    artifactName,
    publish: null,
    buildVersion: metadata.windowsFileVersion,
    mac: {
      icon,
      identity: '-',
      notarize: false,
      hardenedRuntime: false,
      bundleShortVersion: metadata.macShortVersion,
      bundleVersion: metadata.macBundleVersion
    },
    dmg: {
      sign: false,
      writeUpdateInfo: false,
      contents: [
        { x: 130, y: 220, type: 'file' },
        { x: 410, y: 220, type: 'link', path: '/Applications' }
      ]
    },
    win: { icon, signExecutable: false },
    nsis: {
      oneClick: true,
      perMachine: false,
      createStartMenuShortcut: true,
      createDesktopShortcut: false,
      differentialPackage: false,
      packElevateHelper: false
    },
    linux: { icon, executableName: 'xolo', category: 'Network', syncDesktopName: true },
    deb: {
      packageName: 'xolo',
      maintainer: 'Xolo contributors <37559903+AzaelCC@users.noreply.github.com>',
      appArmorProfile: join(import.meta.dirname, 'apparmor-profile'),
      depends: [
        'apparmor', 'libasound2t64', 'libatspi2.0-0t64', 'libgbm1', 'libgtk-3-0t64',
        'libnotify4', 'libnss3', 'libsecret-1-0', 'libx11-xcb1', 'libxss1', 'libxtst6', 'xdg-utils'
      ]
    }
  }
}
