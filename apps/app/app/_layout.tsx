import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { setBackgroundColorAsync } from 'expo-system-ui'
import { useEffect, useState } from 'react'
import { Platform } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ThemeProvider, useTheme } from '../src/design/theme'
import { createRuntimeApi } from '../src/runtime/app-api'
import * as platform from '../src/runtime/platform'
import { Notice, Screen } from '../src/screens/components'
import { StoresProvider } from '../src/state/provider'

export default function RootLayout() {
  return <ThemeProvider><RootContent /></ThemeProvider>
}

function RootContent() {
  const [api] = useState(createRuntimeApi)
  const { colors: { canvas }, scheme } = useTheme()
  useEffect(() => {
    if (Platform.OS === 'web') return
    void setBackgroundColorAsync(canvas).catch(() => {
      // The safe area view still paints the themed canvas if the native window is unavailable.
    })
  }, [canvas])
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: canvas }}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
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
