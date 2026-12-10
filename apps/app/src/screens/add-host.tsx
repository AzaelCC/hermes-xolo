// Design 0002 §5.1 and §7.6: the add-host form, shared by adding a host and editing one. An edit is
// prefilled from HostSummary, which never carries a header value, so every value is entered again.
import { DataError, editableDisplayName, MAX_HEADERS, normalizeBaseUrl, type HostSummary } from '@xolo/data'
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

interface HostFormScreenProps {
  /** The saved host this form edits; absent when it adds one. */
  host?: HostSummary
  onBack(): void
}

export function HostFormScreen({ host, onBack }: HostFormScreenProps) {
  const { hosts } = useStores()
  const [baseUrl, setBaseUrl] = useState(host?.baseUrl ?? '')
  const [displayName, setDisplayName] = useState(host ? editableDisplayName(host) : '')
  const [allowCleartext, setAllowCleartext] = useState(host?.allowCleartext ?? false)
  const [headers, setHeaders] = useState<Array<{ name: string; value: string }>>(
    host?.headerNames.map(name => ({ name, value: '' })) ?? []
  )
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
    // The host keeps the values it has until this save replaces them all, so a value left empty
    // must not look like "keep the old one".
    if (headers.some(header => !header.name.trim() || !header.value)) {
      setError('Enter a name and a value for each custom header.')
      return
    }

    setSaving(true)
    setHeaders(headers.map(({ name }) => ({ name, value: '' })))
    const draft = { baseUrl, displayName, allowCleartext: cleartext, headers }
    const saved = host ? hosts.update(host.id, draft) : hosts.add(draft)
    void saved.then(
      () => onBack(),
      (failure: unknown) => setError(failure instanceof DataError ? failure.message : 'The host could not be saved.')
    ).finally(() => setSaving(false))
  }

  return (
    <Screen title={host ? 'Edit host' : 'Add host'}>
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
      {host && headers.length > 0 && (
        <Text>Xolo never shows stored header values. Enter each one again to save.</Text>
      )}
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
