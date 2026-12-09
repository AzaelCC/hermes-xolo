import { fileURLToPath } from 'node:url'
import reactNative from '@wojtekmaj/vitest-react-native/testing-library'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [reactNative()],
  resolve: {
    alias: [{
      find: /^\.\/transcript\/transcript-dom$/,
      replacement: fileURLToPath(new URL('./src/testing/transcript-dom-stub.tsx', import.meta.url))
    }]
  }
})
