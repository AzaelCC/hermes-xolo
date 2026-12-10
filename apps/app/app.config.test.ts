import { afterEach, expect, it, vi } from 'vitest'
import appConfig from './app.config'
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
