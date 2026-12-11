import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { include: ['spike-voice/**/*.live.ts'], testTimeout: 3_600_000 } })
