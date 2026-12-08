import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useState } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { createRuntimeApi } from '../src/runtime/app-api'
import * as platform from '../src/runtime/platform'
import { Notice, Screen } from '../src/screens/components'
import { StoresProvider } from '../src/state/provider'

export default function RootLayout() {
  const [api] = useState(createRuntimeApi)
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }}>
      <StatusBar style="dark" />
      {api ? (
        <StoresProvider api={api} platform={platform}>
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
