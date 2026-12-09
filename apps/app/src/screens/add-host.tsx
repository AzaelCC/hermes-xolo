// Spike #3 prototype: add-host, restyled with the design language.
import { DataError, MAX_HEADERS, normalizeBaseUrl } from '@xolo/data'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { Button, Screen, SwitchRow, TextField } from '../design/components'
import { useTheme } from '../design/theme'
import { useStores } from '../state/provider'

function allowsPlainHttp(input: string): boolean {
  try {
    return normalizeBaseUrl(input, true).startsWith('http://')
  } catch {
    return false
  }
}

export function AddHostScreen({ onBack }: { onBack(): void }) {
  const theme = useTheme()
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

  const section = { gap: theme.space.md }
  const heading = [theme.type.bodyStrong, { color: theme.colors.textPrimary }]
  return (
    <Screen title="Add host" width="form" back={{ label: 'Back to hosts', onPress: onBack }}>
      <View style={section}>
        <TextField
          label="Host URL"
          placeholder="https://hermes.example.com"
          hint="The address you open Hermes Agent's dashboard at."
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={baseUrl}
          editable={!saving}
          {...(error ? { error } : {})}
          onChangeText={next => {
            setBaseUrl(next)
            setAllowCleartext(false)
          }}
        />
        {showCleartext && (
          <SwitchRow label="Allow plain HTTP" value={allowCleartext} onValueChange={setAllowCleartext} disabled={saving} />
        )}
        <TextField label="Display name (optional)" value={displayName} onChangeText={setDisplayName} editable={!saving} />
      </View>
      <View style={section}>
        <Text accessibilityRole="header" style={heading}>Custom headers</Text>
        {headers.map((header, index) => (
          <View key={index} style={section}>
            <TextField
              label={`Header ${index + 1} name`}
              autoCapitalize="none"
              autoCorrect={false}
              value={header.name}
              editable={!saving}
              onChangeText={name => setHeaders(rows => rows.map((row, at) => at === index ? { ...row, name } : row))}
            />
            <TextField
              label={`Header ${index + 1} value`}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              value={header.value}
              editable={!saving}
              onChangeText={value => setHeaders(rows => rows.map((row, at) => at === index ? { ...row, value } : row))}
            />
            <Button
              variant="danger"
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
      </View>
      <View style={{ flexDirection: 'row', gap: theme.space.sm, flexWrap: 'wrap' }}>
        <Button variant="primary" title={saving ? 'Saving…' : 'Save host'} onPress={save} disabled={saving || !baseUrl.trim()} />
        <Button variant="quiet" title="Cancel" onPress={onBack} disabled={saving} />
      </View>
    </Screen>
  )
}
