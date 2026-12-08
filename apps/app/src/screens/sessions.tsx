// Design 0002 §7.6 (Sessions): `session.list` for the host, from the cache first; refresh on open
// and on pull; new session.
import type { HostSummary } from '@xolo/data'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button, StyleSheet, Text, View } from 'react-native'
import { useStores } from '../state/provider'
import { Notice, Screen } from './components'
import { ConnectionBanner } from './connection-banner'

interface SessionsScreenProps {
  host: HostSummary
  onOpen(sessionId: string): void
  onSignIn(): void
  onBack(): void
}

export function SessionsScreen({ host, onOpen, onSignIn, onBack }: SessionsScreenProps) {
  const { connections, sessionList } = useStores()
  const { rows, refreshing, failed } = useSyncExternalStore(sessionList.subscribe, sessionList.getState)
  const open = useSyncExternalStore(
    connections.subscribe,
    () => connections.getState().byHost.get(host.id)?.kind === 'open'
  )
  const [creating, setCreating] = useState(false)
  const [createFailed, setCreateFailed] = useState(false)

  useEffect(() => sessionList.show(host.id), [sessionList, host.id])

  function create(): void {
    if (creating) return
    setCreating(true)
    setCreateFailed(false)
    void sessionList.create().then(
      sessionId => onOpen(sessionId),
      () => setCreateFailed(true)
    ).finally(() => setCreating(false))
  }

  return (
    <Screen
      title={`Sessions on ${host.displayName}`}
      refresh={{ refreshing, onRefresh: () => { void sessionList.refresh() } }}
    >
      <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />
      <Button title="New session" onPress={create} disabled={!open || creating} />
      {createFailed && <Notice>The session could not be created. Try again.</Notice>}
      {failed && <Notice>Xolo could not refresh the sessions.</Notice>}
      {rows === undefined && !failed && <Text>Loading sessions…</Text>}
      {rows?.length === 0 && <Text>No sessions yet.</Text>}
      {rows?.map(row => (
        <View key={row.sessionId} style={styles.row}>
          <Button title={row.title ?? 'Untitled session'} onPress={() => onOpen(row.sessionId)} />
          {row.preview && <Text numberOfLines={2}>{row.preview}</Text>}
        </View>
      ))}
      <Button title="Refresh" onPress={() => { void sessionList.refresh() }} disabled={!open || refreshing} />
      <Button title="Back to hosts" onPress={onBack} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { borderBottomColor: '#ccc', borderBottomWidth: 1, gap: 4, paddingBottom: 12 }
})
