import '../global.css'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useState, type PropsWithChildren } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ThemeProvider, useTheme } from '../src/design/theme'
import { demoApi, demoPlatform, demoMode } from '../src/prototype/demo'
import { createRuntimeApi } from '../src/runtime/app-api'
import * as platform from '../src/runtime/platform'
import { Notice, Screen } from '../src/screens/components'
import { StoresProvider } from '../src/state/provider'

function Themed({ children }: PropsWithChildren) {
  const theme = useTheme()
  // The native window behind the React root, so no white flashes through in dark mode.
  useEffect(() => { void SystemUI.setBackgroundColorAsync(theme.colors.canvas) }, [theme.colors.canvas])
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.canvas }}>
      <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
      {children}
    </SafeAreaView>
  )
}

export default function RootLayout() {
  const [api] = useState(() => (demoMode ? demoApi() : createRuntimeApi()))
  return (
    <ThemeProvider>
      <Themed>
        {api ? (
          <StoresProvider api={api} platform={demoMode ? demoPlatform : platform}>
            <Stack screenOptions={{ headerShown: false }} />
          </StoresProvider>
        ) : (
          <Screen title="Xolo">
            <Notice>Open Xolo in the desktop app or on a mobile device.</Notice>
          </Screen>
        )}
      </Themed>
    </ThemeProvider>
  )
}
