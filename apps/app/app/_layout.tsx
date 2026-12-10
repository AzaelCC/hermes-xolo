import type { AppApi } from '@xolo/data'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useState } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { demoApi, demoMode, demoPlatform } from '../src/demo'
import { createRuntimeApi } from '../src/runtime/app-api'
import * as platform from '../src/runtime/platform'
import { Notice, Screen } from '../src/screens/components'
import { StoresProvider, type StoresPlatform } from '../src/state/provider'

interface Root {
  api: AppApi | undefined
  platform: StoresPlatform
}

/**
 * The trusted runtime's AppApi and the stores' platform. With `EXPO_PUBLIC_XOLO_DEMO=1` at bundle
 * time both come from the in-memory demo host; otherwise from the platform (design 0003 §12.2).
 */
export function createRoot(): Root {
  if (demoMode) return { api: demoApi(), platform: demoPlatform }
  return { api: createRuntimeApi(), platform }
}

export default function RootLayout() {
  const [root] = useState(createRoot)
  const { api } = root
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }}>
      <StatusBar style="dark" />
      {api ? (
        <StoresProvider api={api} platform={root.platform}>
          <Stack screenOptions={{ headerShown: false }} />
        </StoresProvider>
      ) : (
        <Screen title="Xolo">
          <Notice>Open Xolo in the desktop app or on a mobile device.</Notice>
        </Screen>
      )}
    </SafeAreaView>
  )
}
