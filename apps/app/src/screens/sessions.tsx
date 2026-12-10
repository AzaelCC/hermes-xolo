// Design 0002 §7.6 (Sessions): `session.list` for the host, from the cache first; refresh on open
// and on pull; new session.
import type { HostSummary } from '@xolo/data'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button, StyleSheet, Text, View } from 'react-native'
import { isMissingSecret } from '../state/hosts'
import { useStores } from '../state/provider'
import { MissingHeaderNotice, Notice, Screen } from './components'
import { ConnectionBanner } from './connection-banner'

interface SessionsScreenProps {
  host: HostSummary
  onOpen(sessionId: string): void
  onSignIn(): void
  onEditHost(): void
  onBack(): void
}

export function SessionsScreen({ host, onOpen, onSignIn, onEditHost, onBack }: SessionsScreenProps) {
  const { auth, connections, sessionList } = useStores()
  const { rows, refreshing, failed } = useSyncExternalStore(sessionList.subscribe, sessionList.getState)
  const open = useSyncExternalStore(
    connections.subscribe,
    () => connections.getState().byHost.get(host.id)?.kind === 'open'
  )
  const [creating, setCreating] = useState(false)
  const [createFailed, setCreateFailed] = useState(false)
  const [headerMissing, setHeaderMissing] = useState(false)
  /** A read failed for a missing value; the next successful one skips the retry delay. */
  const wasMissing = useRef(false)

  useEffect(() => sessionList.show(host.id), [sessionList, host.id])

  // Design 0002 §5.1: a host that lost a header value cannot build a session, so the socket and
  // every call fail. Ask the host for its sign-in state to tell that apart from a network failure.
  // A list refresh replaces the host object (markUsed does so on open, an edit once saved), so the
  // read can happen twice; the second one is what notices an entered value.
  useEffect(() => {
    let active = true
    void auth.load(host.id).then(
      () => {
        if (!active) return
        setHeaderMissing(false)
        if (wasMissing.current) {
          wasMissing.current = false
          // The edit replaced the configuration: dial now instead of waiting out the retry delay.
          connections.wake()
        }
      },
      (failure: unknown) => {
        if (!active) return
        wasMissing.current = isMissingSecret(failure)
        setHeaderMissing(wasMissing.current)
      }
    )
    return () => { active = false }
  }, [auth, connections, host])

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
      {headerMissing ? (
        <MissingHeaderNotice onEdit={onEditHost} />
      ) : <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />}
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
