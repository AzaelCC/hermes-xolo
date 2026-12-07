// A placeholder until the first app lands (design 0002 §7): it proves the workspace builds and
// runs on every platform.
import { StatusBar } from 'expo-status-bar'
import { Platform, StyleSheet, Text, View } from 'react-native'

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Xolo</Text>
      <Text>Phase 0: nothing to use yet. Running on {Platform.OS}.</Text>
      <StatusBar style="auto" />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  title: { fontSize: 28, fontWeight: '600' }
})
