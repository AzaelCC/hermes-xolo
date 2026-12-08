import type { PropsWithChildren } from 'react'
import { ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'

export function Screen({ title, children }: PropsWithChildren<{ title: string }>) {
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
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

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 24, gap: 16 },
  title: { fontSize: 28, fontWeight: '600', color: '#171717' },
  field: { gap: 4 },
  input: { borderColor: '#777', borderWidth: 1, borderRadius: 4, padding: 10, color: '#171717' }
})
