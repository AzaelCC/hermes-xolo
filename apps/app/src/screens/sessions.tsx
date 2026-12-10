// Design 0002 §7.6 (Sessions): `session.list` for the host, from the cache first; refresh on open
// and on pull; new session. Spike #3 prototype: restyled with the design language.
import type { HostSummary } from '@xolo/data'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Text, View } from 'react-native'
import { Button, ListRow, Notice, Screen } from '../design/components'
import { useTheme } from '../design/theme'
import { useStores } from '../state/provider'
import { ConnectionBanner } from './connection-banner'
import { useWideSessions } from './sessions-layout'

interface SessionsScreenProps {
  host: HostSummary
  onOpen(sessionId: string): void
  onSignIn(): void
  onBack(): void
}

/** "now", "5 min", "3 h", "2 d", then the date. */
export function age(updatedAt: number, now = Date.now()): string | undefined {
  if (!updatedAt) return undefined
  const minutes = Math.floor((now - updatedAt) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))} d`
  return new Date(updatedAt).toLocaleDateString()
}

export function SessionsScreen({ host, onOpen, onSignIn, onBack }: SessionsScreenProps) {
  const theme = useTheme()
  const wide = useWideSessions()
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

  const quiet = [theme.type.body, { color: theme.colors.textSecondary }]
  return (
    <Screen
      title={host.displayName}
      largeTitle
      surface={wide ? 'subtle' : 'canvas'}
      back={{ label: 'Hosts', onPress: onBack }}
      actions={<Button variant="primary" title="New" accessibilityLabel="New session" onPress={create} disabled={!open || creating} />}
      refresh={{ refreshing, onRefresh: () => { void sessionList.refresh() } }}
    >
      <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />
      {createFailed && <Notice>The session could not be created. Try again.</Notice>}
      {failed && <Notice>Xolo could not refresh the sessions.</Notice>}
      {rows === undefined && !failed && <Text style={quiet}>Loading sessions…</Text>}
      {rows?.length === 0 && <Text style={quiet}>No sessions yet.</Text>}
      <View style={{ gap: theme.space.xxs, marginHorizontal: -theme.space.sm }}>
        {rows?.map(row => (
          <ListRow
            key={row.sessionId}
            title={row.title ?? 'Untitled session'}
            {...(row.preview ? { subtitle: row.preview } : {})}
            {...(age(row.updatedAt) ? { meta: age(row.updatedAt) } : {})}
            onPress={() => onOpen(row.sessionId)}
          />
        ))}
      </View>
      {theme.desktop && (
        <Button variant="quiet" title="Refresh" onPress={() => { void sessionList.refresh() }} disabled={!open || refreshing} />
      )}
    </Screen>
  )
}
