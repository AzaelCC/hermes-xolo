import type { ExpoConfig } from 'expo/config'
import { readAndroidReleaseMetadata } from './scripts/android-release-metadata.mjs'

// The theme's canvas, by scheme (design 0003 §4): the launch screen paints what the first frame
// paints, and Expo's config loader cannot import the TypeScript tokens. `app.config.test.ts` keeps
// these equal to `colorRoles`.
/* eslint-disable no-restricted-syntax -- the canvas colours above */
const canvas = { light: '#F5F5F2', dark: '#111415' }
/* eslint-enable no-restricted-syntax */

const developmentConfig = {
  name: 'Xolo',
  slug: 'xolo',
  scheme: 'dev.xolo.app',
  version: '0.0.0',
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  icon: './assets/icon.png',
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'dev.xolo.app',
    icon: {
      light: './assets/icon.png',
      dark: './assets/icon-dark.png',
      tinted: './assets/icon-tinted.png'
    },
    infoPlist: {
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: true
      },
      // Spike #1 prototype: a call keeps going with the screen locked (checklist item 6).
      UIBackgroundModes: ['audio']
    }
  },
  android: {
    package: 'dev.xolo.app',
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      monochromeImage: './assets/adaptive-icon-monochrome.png',
      backgroundColor: canvas.light
    }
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
    [
      'expo-splash-screen',
      {
        image: './assets/splash.png',
        imageWidth: 200,
        resizeMode: 'contain',
        backgroundColor: canvas.light,
        dark: {
          image: './assets/splash-dark.png',
          backgroundColor: canvas.dark
        }
      }
    ],
    'expo-sqlite',
    './plugins/withLiveFontScale',
    './plugins/withNetworkSecurityConfig',
    'expo-router',
    ['@config-plugins/react-native-webrtc', { microphonePermission: 'Xolo uses the microphone for live voice.' }]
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
