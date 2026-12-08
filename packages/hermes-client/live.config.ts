import { defineConfig } from 'vitest/config'

import { readSettings } from './live/support.ts'

readSettings(process.env)

export default defineConfig({
  test: {
    include: ['packages/hermes-client/live/**/*.live.ts'],
    // The live host and its orphan timer need wall time; unit tests use fake timers.
    testTimeout: 600_000,
    hookTimeout: 60_000,
    fileParallelism: false
  }
})
