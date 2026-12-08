// A placeholder until the first app lands (design 0002 §7): it proves the workspace builds and
// runs on every platform, and on desktop that the renderer reaches main's AppApi (#47).
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { Platform, StyleSheet, Text, View } from 'react-native'
import { desktopAppApi } from './src/desktop'

const desktop = desktopAppApi()

function useDesktopHosts(): string | undefined {
  const [hosts, setHosts] = useState<string>()
  useEffect(() => {
    if (!desktop) return undefined
    let current = true
    const load = () => {
      desktop.hosts.list().then(
        list => { if (current) setHosts(`${list.length} saved host${list.length === 1 ? '' : 's'}`) },
        (error: unknown) => { if (current) setHosts(error instanceof Error ? error.message : 'Hosts unavailable') }
      )
    }
    load()
    const stop = desktop.hosts.onChange(load)
    return () => {
      current = false
      stop()
    }
  }, [])
  return hosts
}

export default function App() {
  const hosts = useDesktopHosts()
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Xolo</Text>
      <Text>Phase 0: nothing to use yet. Running on {Platform.OS}.</Text>
      {hosts === undefined ? null : <Text testID="desktop-hosts">Desktop: {hosts}</Text>}
      <StatusBar style="auto" />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  title: { fontSize: 28, fontWeight: '600' }
})
