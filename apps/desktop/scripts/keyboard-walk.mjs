#!/usr/bin/env node
// The Electron keyboard walk (design 0003 §7.4, §10.6; DESIGN.md › Checking your screen). Builds
// the renderer on the demo host, then starts Electron with the routes in XOLO_KEYBOARD_WALK. Main
// prints the report and exits non-zero when a stop has no accessible name or no focus indicator.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const routes = process.argv.slice(2)
if (routes.length === 0) {
  console.error('Usage: pnpm --filter @xolo/desktop keyboard-walk <route>…')
  console.error('Example: pnpm --filter @xolo/desktop keyboard-walk / /sessions/demo/s1')
  process.exit(2)
}

// `start` exports the web bundle, builds main and runs Electron. The demo host needs no Hermes
// Agent, and Expo inlines EXPO_PUBLIC_XOLO_DEMO while it bundles.
const result = spawnSync('pnpm', ['run', 'start'], {
  cwd: packageRoot,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    EXPO_PUBLIC_XOLO_DEMO: '1',
    XOLO_KEYBOARD_WALK: routes.join(',')
  }
})

if (result.error) {
  console.error(result.error)
  process.exit(1)
}
process.exit(result.status ?? 1)
