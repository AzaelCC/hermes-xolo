import { describe, expect, it, vi } from 'vitest'

const secureStore = vi.hoisted(() => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: vi.fn(async (_key: string, _options?: unknown): Promise<string | null> => 'value'),
  setItemAsync: vi.fn(async (_key: string, _value: string, _options?: unknown): Promise<void> => {}),
  deleteItemAsync: vi.fn(async (_key: string, _options?: unknown): Promise<void> => {})
}))

// The module under test is the app's real adapter; only the native module is replaced.
vi.mock('expo-secure-store', () => secureStore)

import { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY } from 'expo-secure-store'

import { mobileSecretStore } from './secret-store'

describe('mobileSecretStore', () => {
  it('passes AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY on every call', async () => {
    secureStore.getItemAsync.mockClear()
    secureStore.setItemAsync.mockClear()
    secureStore.deleteItemAsync.mockClear()

    await mobileSecretStore.get('hermes.auth.host')
    await mobileSecretStore.set('hermes.auth.host', 'value')
    await mobileSecretStore.delete('hermes.auth.host')

    const expected = { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }
    expect(secureStore.getItemAsync).toHaveBeenCalledWith('hermes.auth.host', expected)
    expect(secureStore.setItemAsync).toHaveBeenCalledWith('hermes.auth.host', 'value', expected)
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith('hermes.auth.host', expected)
  })
})
