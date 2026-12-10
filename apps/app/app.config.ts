import type { ExpoConfig } from 'expo/config'
import { readAndroidReleaseMetadata } from './scripts/android-release-metadata.mjs'

const developmentConfig = {
  name: 'Xolo',
  slug: 'xolo',
  scheme: 'dev.xolo.app',
  version: '0.0.0',
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'dev.xolo.app',
    infoPlist: {
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: true
      }
    }
  },
  android: {
    package: 'dev.xolo.app'
  },
  web: {
    output: 'single'
  },
  plugins: [
    [
      'expo-secure-store',
      {
        configureAndroidBackup: true
      }
    ],
    'expo-web-browser',
    'expo-sqlite',
    './plugins/withLiveFontScale',
    './plugins/withNetworkSecurityConfig',
    'expo-router'
  ]
} satisfies ExpoConfig

export default function appConfig(): ExpoConfig {
  const metadataFile = process.env.XOLO_RELEASE_METADATA
  if (!metadataFile) return developmentConfig

  const { version, androidVersionCode } = readAndroidReleaseMetadata(metadataFile)
  return {
    ...developmentConfig,
    version,
    android: { ...developmentConfig.android, versionCode: androidVersionCode },
    plugins: [...developmentConfig.plugins, './plugins/withUnsignedAndroidRelease']
  }
}
