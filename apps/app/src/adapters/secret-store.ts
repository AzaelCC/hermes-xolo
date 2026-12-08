// Design 0002 §4.1: expo-secure-store backs the mobile SecretStore. Every call asks for the
// "after first unlock, this device only" keychain class: background reconnects need the first
// part, and the second keeps values out of backups and off other devices.

import type { SecretStore } from '@xolo/hermes-client/host'
import * as SecureStore from 'expo-secure-store'

const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
}

export const mobileSecretStore: SecretStore = {
  get: key => SecureStore.getItemAsync(key, options),
  set: async (key, value) => {
    await SecureStore.setItemAsync(key, value, options)
  },
  delete: async key => {
    await SecureStore.deleteItemAsync(key, options)
  }
}
