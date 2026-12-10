// Design 0002 §7.6 (Sessions): `session.list` for the host, from the cache first; refresh on open
// and on pull; new session. Spike #3 prototype: restyled with the design language.
import type { HostSummary } from '@xolo/data'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useGlobalSearchParams } from 'expo-router'
import { Pressable, Text, TextInput, View } from 'react-native'
import { Button, ListRow, Notice, Screen, SectionLabel, SidebarHeader, SidebarRow } from '../design/components'
import { Icon } from '../design/icons'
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
  const { sessionId: openId } = useGlobalSearchParams<{ sessionId?: string }>()
  if (wide) {
    const dayAgo = Date.now() - 24 * 60 * 60_000
    const today = rows?.filter(row => row.updatedAt >= dayAgo) ?? []
    const earlier = rows?.filter(row => row.updatedAt < dayAgo) ?? []
    const section = (label: string, list: typeof today) => list.length > 0 && (
      <View key={label}>
        <SectionLabel>{label}</SectionLabel>
        {list.map(row => (
          <SidebarRow
            key={row.sessionId}
            title={row.title ?? 'Untitled session'}
            {...(age(row.updatedAt) ? { meta: age(row.updatedAt) } : {})}
            selected={row.sessionId === openId}
            onPress={() => onOpen(row.sessionId)}
          />
        ))}
      </View>
    )
    return (
      <Screen title={host.displayName} surface="subtle" bar={false} width="full" scroll={false}>
        <SidebarHeader hostName={host.displayName} connected={open} onNew={create} newDisabled={!open || creating} onHosts={onBack} />
        <View style={{ paddingHorizontal: theme.space.md, paddingBottom: theme.space.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.sm, height: 34, borderRadius: theme.radius.full, backgroundColor: theme.colors.surfacePressed, paddingHorizontal: theme.space.md }}>
            <Icon name="search" color={theme.colors.textTertiary} size={14} />
            <TextInput accessibilityLabel="Search sessions" placeholder="Search" placeholderTextColor={theme.colors.textTertiary} style={[theme.type.small, { flex: 1, color: theme.colors.textPrimary, paddingVertical: 0 }]} />
          </View>
        </View>
        <View style={{ flex: 1, paddingHorizontal: theme.space.md, gap: theme.space.lg }}>
          <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />
          {createFailed && <Notice>The session could not be created. Try again.</Notice>}
          {failed && <Notice>Xolo could not refresh the sessions.</Notice>}
          <View>
            {section('Today', today)}
            {section('Earlier', earlier)}
          </View>
        </View>
        <View style={{ padding: theme.space.md, borderTopWidth: 1, borderTopColor: theme.colors.borderSubtle }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Settings" style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.sm + 2, height: 36, paddingHorizontal: theme.space.sm, borderRadius: theme.radius.md }}>
            <Icon name="settings" color={theme.colors.textSecondary} size={16} />
            <Text style={[theme.type.small, { color: theme.colors.textSecondary }]}>Settings</Text>
          </Pressable>
        </View>
      </Screen>
    )
  }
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
