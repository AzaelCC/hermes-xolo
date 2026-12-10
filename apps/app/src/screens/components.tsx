import type { PropsWithChildren } from 'react'
import { Button, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'

interface ScreenProps {
  title: string
  /** Pull to refresh, where the platform has it. */
  refresh?: { refreshing: boolean; onRefresh(): void }
}

export function Screen({ title, refresh, children }: PropsWithChildren<ScreenProps>) {
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={refresh && <RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} />}
    >
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {children}
    </ScrollView>
  )
}

export function Field({ label, ...input }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text>{label}</Text>
      <TextInput {...input} accessibilityLabel={label} style={styles.input} />
    </View>
  )
}

export function Notice({ children }: { children: string }) {
  return <Text accessibilityRole="alert">{children}</Text>
}

/** Design 0002 §5.1: a stored header value is gone, and only an edit can bring it back. */
export function MissingHeaderNotice({ onEdit }: { onEdit(): void }) {
  return (
    <>
      <Notice>A custom header value for this host is missing. Edit the host and enter it again.</Notice>
      <Button title="Edit host" onPress={onEdit} />
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 24, gap: 16 },
  title: { fontSize: 28, fontWeight: '600', color: '#171717' },
  field: { gap: 4 },
  input: { borderColor: '#777', borderWidth: 1, borderRadius: 4, padding: 10, color: '#171717' }
})
