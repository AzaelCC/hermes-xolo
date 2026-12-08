import { DataError, MAX_HEADERS, normalizeBaseUrl } from '@xolo/data'
import { useState } from 'react'
import { Button, StyleSheet, Switch, Text, View } from 'react-native'
import { useStores } from '../state/provider'
import { Field, Notice, Screen } from './components'

function allowsPlainHttp(input: string): boolean {
  try {
    return normalizeBaseUrl(input, true).startsWith('http://')
  } catch {
    return false
  }
}

export function AddHostScreen({ onBack }: { onBack(): void }) {
  const { hosts } = useStores()
  const [baseUrl, setBaseUrl] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [allowCleartext, setAllowCleartext] = useState(false)
  const [headers, setHeaders] = useState<Array<{ name: string; value: string }>>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const showCleartext = allowsPlainHttp(baseUrl)

  function save(): void {
    if (saving) return
    setError(undefined)
    const cleartext = showCleartext && allowCleartext
    try {
      normalizeBaseUrl(baseUrl, cleartext)
    } catch (failure) {
      setError(failure instanceof DataError ? failure.message : 'Check the host URL.')
      return
    }

    setSaving(true)
    setHeaders(headers.map(({ name }) => ({ name, value: '' })))
    void hosts.add({ baseUrl, displayName, allowCleartext: cleartext, headers }).then(
      onBack,
      (failure: unknown) => setError(failure instanceof DataError ? failure.message : 'The host could not be saved.')
    ).finally(() => setSaving(false))
  }

  return (
    <Screen title="Add host">
      <Field
        label="Host URL"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={baseUrl}
        editable={!saving}
        onChangeText={text => {
          setBaseUrl(text)
          setAllowCleartext(false)
        }}
      />
      {showCleartext && (
        <View style={styles.option}>
          <Switch
            accessibilityLabel="Allow plain HTTP"
            value={allowCleartext}
            onValueChange={setAllowCleartext}
            disabled={saving}
          />
          <Text>Allow plain HTTP</Text>
        </View>
      )}
      <Field label="Display name (optional)" value={displayName} onChangeText={setDisplayName} editable={!saving} />
      {headers.map((header, index) => (
        <View key={index} style={styles.header}>
          <Field
            label={`Header ${index + 1} name`}
            autoCapitalize="none"
            autoCorrect={false}
            value={header.name}
            editable={!saving}
            onChangeText={name => setHeaders(rows => rows.map((row, at) => at === index ? { ...row, name } : row))}
          />
          <Field
            label={`Header ${index + 1} value`}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            value={header.value}
            editable={!saving}
            onChangeText={value => setHeaders(rows => rows.map((row, at) => at === index ? { ...row, value } : row))}
          />
          <Button
            title={`Remove header ${index + 1}`}
            onPress={() => setHeaders(rows => rows.filter((_, at) => at !== index))}
            disabled={saving}
          />
        </View>
      ))}
      <Button
        title="Add custom header"
        onPress={() => setHeaders(rows => [...rows, { name: '', value: '' }])}
        disabled={saving || headers.length >= MAX_HEADERS}
      />
      {error && <Notice>{error}</Notice>}
      <Button title={saving ? 'Saving…' : 'Save host'} onPress={save} disabled={saving || !baseUrl.trim()} />
      <Button title="Cancel" onPress={onBack} disabled={saving} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  header: { gap: 8 }
})
