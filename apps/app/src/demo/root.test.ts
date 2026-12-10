import { expect, it, vi } from 'vitest'

const runtimeApi = vi.hoisted(() => ({ kind: 'runtime AppApi' }))
const buildGateway = vi.hoisted(() => vi.fn())
// `demoMode` is read when the module loads; make sure the suite does not inherit the variable.
vi.hoisted(() => { delete process.env.EXPO_PUBLIC_XOLO_DEMO })
vi.mock('../runtime/app-api', () => ({ createRuntimeApi: () => runtimeApi }))
vi.mock('../runtime/platform', () => ({
  buildGateway,
  randomId: () => 'runtime-id',
  watchLifecycle: () => () => {}
}))
// Importing the route reaches native modules the test environment does not provide.
vi.mock('expo-router', () => ({ Stack: () => null }))
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }))
vi.mock('expo-system-ui', () => ({ setBackgroundColorAsync: vi.fn() }))
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: () => null }))

import { createRoot } from '../../app/_layout'

it('uses the runtime AppApi and platform without the demo variable', () => {
  const root = createRoot()
  expect(root.api).toBe(runtimeApi)
  expect(root.platform.buildGateway).toBe(buildGateway)
})
