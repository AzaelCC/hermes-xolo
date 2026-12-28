import type { AppApi } from '@xolo/data'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { setBackgroundColorAsync } from 'expo-system-ui'
import { useEffect, useState } from 'react'
import { Platform } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Notice, Screen } from '../src/design'
import { demoApi, demoMode, demoPlatform } from '../src/demo'
import { ThemeProvider, useTheme } from '../src/design/theme'
import { LabPanel } from '../src/feel/LabPanel'
import { FeelStack } from '../src/feel/nav-stack'
import { useVariants } from '../src/feel/variants'
import { createRuntimeApi } from '../src/runtime/app-api'
import * as platform from '../src/runtime/platform'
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
  return <ThemeProvider><RootContent /></ThemeProvider>
}

function RootContent() {
  const [root] = useState(createRoot)
  const { api } = root
  const { nav: version } = useVariants()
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
        <StoresProvider api={api} platform={root.platform}>
          {version === 'today' || Platform.OS === 'web'
            ? <Stack screenOptions={{ headerShown: false }} />
            : <FeelStack version={version} />}
          <LabPanel />
        </StoresProvider>
      ) : (
        <Screen title="Xolo">
          <Notice>Open Xolo in the desktop app or on a mobile device.</Notice>
        </Screen>
      )}
    </SafeAreaView>
  )
}
