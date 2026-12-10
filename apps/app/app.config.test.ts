import { expect, it } from 'vitest'
import config from './app.config'
import previousConfig from './test-fixtures/app-before-release.json'

it('preserves the previous Expo configuration for development', () => {
  expect(config).toStrictEqual(previousConfig.expo)
})
