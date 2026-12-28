import { fileURLToPath } from 'node:url'
import reactNative from '@wojtekmaj/vitest-react-native/testing-library'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [reactNative({
    babelPlugins: ['react-native-worklets/plugin'],
    nativeResolver: 'react-native-reanimated/jest/resolver'
  })],
  // As metro.config.js does: @streamdown/code gets our list of languages for `shiki`.
  resolve: {
    alias: [{ find: /^shiki$/, replacement: fileURLToPath(new URL('./src/transcript/dom/shiki-languages.ts', import.meta.url)) }]
  },
  test: { server: { deps: { inline: ['@streamdown/code'] } } }
})
