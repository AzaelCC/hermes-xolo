import { afterEach, expect, it, vi } from 'vitest'
import appConfig from './app.config'
import { colorRoles } from './src/design/tokens'
import previousConfig from './test-fixtures/app-before-release.json'

afterEach(() => vi.unstubAllEnvs())

it('preserves the previous Expo configuration for development', () => {
  vi.stubEnv('XOLO_RELEASE_METADATA', undefined)
  expect(appConfig()).toStrictEqual(previousConfig.expo)
})

it('uses release versions and removes release debug signing only with metadata', () => {
  vi.stubEnv('XOLO_RELEASE_METADATA', './test-fixtures/android-release-metadata.json')
  expect(appConfig()).toStrictEqual({
    ...previousConfig.expo,
    version: '0.1.0-rc.1',
    android: { ...previousConfig.expo.android, versionCode: 10001 },
    plugins: [...previousConfig.expo.plugins, './plugins/withUnsignedAndroidRelease']
  })
})

it('gives each platform the mark’s renders, and the launch screen the canvas in both schemes', () => {
  vi.stubEnv('XOLO_RELEASE_METADATA', undefined)
  const config = appConfig()
  expect(config.icon).toBe('./assets/icon.png')
  expect(config.ios?.icon).toEqual({
    light: './assets/icon.png',
    dark: './assets/icon-dark.png',
    tinted: './assets/icon-tinted.png'
  })
  expect(config.android?.adaptiveIcon).toEqual({
    foregroundImage: './assets/adaptive-icon.png',
    monochromeImage: './assets/adaptive-icon-monochrome.png',
    backgroundColor: colorRoles.light.canvas
  })
  expect(config.plugins).toContainEqual([
    'expo-splash-screen',
    {
      image: './assets/splash.png',
      imageWidth: 200,
      resizeMode: 'contain',
      backgroundColor: colorRoles.light.canvas,
      dark: {
        image: './assets/splash-dark.png',
        backgroundColor: colorRoles.dark.canvas
      }
    }
  ])
})
