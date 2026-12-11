import { useState, type PropsWithChildren } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { Button } from './Button'
import { Icon } from './icons'
import { Mark } from './Mark'
import { useStyles, useTheme, type Theme } from './theme'
import { useRefreshShortcut, type Refresh } from './useRefreshShortcut'

export interface SidebarSession {
  id: string
  title: string
  /** Empty when the host gave no time. */
  age: string
}

interface SidebarProps {
  hostName: string
  connected: boolean
  today: readonly SidebarSession[]
  earlier: readonly SidebarSession[]
  selectedId?: string
  onSwitchHost(): void
  onNewSession(): void
  newSessionDisabled?: boolean
  onSelectSession(id: string): void
  /** The Settings row shows only when there is somewhere for it to go. */
  onSettings?(): void
  /** A Refresh button and Mod+R on desktop, pull to refresh on a tablet (design 0003 §3.4). */
  refresh?: Refresh
  /** What the list says while it has no rows: loading, or none yet. */
  message?: string
}

/** Its children sit above the sessions: the connection's banner and whatever failed. */
export function Sidebar({
  hostName, connected, today, earlier, selectedId, onSwitchHost, onNewSession, newSessionDisabled,
  onSelectSession, onSettings, refresh, message, children
}: PropsWithChildren<SidebarProps>) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const [searchFocused, setSearchFocused] = useState(false)
  const status = connected ? 'Connected' : 'Offline'
  const desktopEdge = theme.desktop ? { dataSet: { xoloFocusEdge: true } } : {}
  const desktopRefresh = theme.desktop ? refresh : undefined
  useRefreshShortcut(desktopRefresh)

  return (
    <View style={styles.sidebar}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Switch host, ${hostName}, ${status}`}
          onPress={onSwitchHost}
          style={({ pressed }) => [styles.host, pressed && styles.pressed]}
        >
          <Mark size={24} />
          <View style={styles.hostText}>
            <Text numberOfLines={1} style={styles.hostName}>{hostName}</Text>
            <View style={styles.status}>
              <View style={[styles.dot, connected && styles.connected]} />
              <Text style={styles.secondaryText}>{status}</Text>
            </View>
          </View>
          <Icon name="chevronDown" color="textTertiary" size={16} />
        </Pressable>
        <Button title="New session" icon="plus" variant="secondary" block
          disabled={newSessionDisabled} onPress={onNewSession} />
        <View {...desktopEdge} style={[styles.search, searchFocused && styles.focused]}>
          <Icon name="search" color="textTertiary" size={16} />
          <TextInput
            accessibilityLabel="Search sessions"
            placeholder="Search"
            placeholderTextColor={theme.colors.textTertiary}
            readOnly
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            style={styles.searchInput}
          />
        </View>
      </View>
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.sections}
        keyboardShouldPersistTaps="handled"
        refreshControl={!theme.desktop && refresh ? (
          <RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}
            tintColor={theme.colors.textTertiary} colors={[theme.colors.textTertiary]} />
        ) : undefined}
      >
        {children}
        {!!message && <Text style={styles.message}>{message}</Text>}
        <SessionSection title="Today" sessions={today} selectedId={selectedId} onSelect={onSelectSession} styles={styles} />
        <SessionSection title="Earlier" sessions={earlier} selectedId={selectedId} onSelect={onSelectSession} styles={styles} />
      </ScrollView>
      {(onSettings || desktopRefresh) && (
        <View style={styles.footer}>
          {onSettings && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Settings"
              onPress={onSettings}
              style={({ pressed }) => [styles.settings, pressed && styles.pressed]}
            >
              <Icon name="settings" color="textSecondary" size={16} />
              <Text style={styles.settingsText}>Settings</Text>
            </Pressable>
          )}
          {desktopRefresh && (
            <Button title="Refresh" variant="quiet"
              disabled={desktopRefresh.refreshing} onPress={desktopRefresh.onRefresh} />
          )}
        </View>
      )}
    </View>
  )
}

interface SessionSectionProps {
  title: string
  sessions: readonly SidebarSession[]
  selectedId?: string
  onSelect(id: string): void
  styles: ReturnType<typeof makeStyles>
}

function SessionSection({ title, sessions, selectedId, onSelect, styles }: SessionSectionProps) {
  if (sessions.length === 0) return null

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
      {sessions.map(session => (
        <SessionRow key={session.id} session={session} selected={session.id === selectedId} onSelect={onSelect} styles={styles} />
      ))}
    </View>
  )
}

function SessionRow({ session, selected, onSelect, styles }: {
  session: SidebarSession
  selected: boolean
  onSelect(id: string): void
  styles: ReturnType<typeof makeStyles>
}) {
  const [hovered, setHovered] = useState(false)
  const { desktop } = useTheme()
  const { id, title, age } = session
  // react-native-web drops `accessibilityState.selected`; the open session is the current page.
  const current = desktop && selected ? { 'aria-current': 'page' as const } : {}

  return (
    <Pressable
      {...current}
      accessibilityRole="button"
      accessibilityLabel={[title, age].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      onPress={() => onSelect(id)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.row, selected && styles.selected, !selected && (pressed || hovered) && styles.pressed
      ]}
    >
      <Text numberOfLines={1} style={[styles.rowTitle, selected && styles.rowTitleSelected]}>{title}</Text>
      {!!age && <Text style={styles.secondaryText}>{age}</Text>}
    </Pressable>
  )
}

const makeStyles = (t: Theme) => {
  const { lineHeight: _lineHeight, ...searchType } = t.type.small
  return StyleSheet.create({
    sidebar: {
      width: t.layout.sidebarWidth, flexShrink: 0, backgroundColor: t.colors.surfaceSubtle,
      borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: t.colors.borderSubtle
    },
    header: {
      gap: t.space.md, paddingHorizontal: t.space.md,
      paddingTop: t.space.lg, paddingBottom: t.space.md
    },
    host: {
      flexDirection: 'row', alignItems: 'center', gap: t.space.sm + t.space.xxs,
      minHeight: Math.max(40, t.hitTarget), paddingHorizontal: t.space.sm, borderRadius: t.radius.md,
      backgroundColor: t.colors.surfaceSubtle
    },
    hostText: { flex: 1, minWidth: 0 },
    hostName: { ...t.type.small, fontWeight: '600', color: t.colors.textPrimary },
    status: { flexDirection: 'row', alignItems: 'center', gap: t.space.xs },
    dot: { width: 6, height: 6, borderRadius: t.radius.full, backgroundColor: t.colors.textTertiary },
    connected: { backgroundColor: t.colors.accentFill },
    secondaryText: { ...t.type.caption, color: t.colors.textTertiary, flexShrink: 0 },
    search: {
      flexDirection: 'row', alignItems: 'center', gap: t.space.sm, minHeight: Math.max(34, t.hitTarget),
      backgroundColor: t.colors.surfacePressed, paddingHorizontal: t.space.md,
      borderWidth: 1, borderColor: t.colors.borderControl, borderRadius: t.radius.full
    },
    searchInput: {
      ...searchType, color: t.colors.textPrimary, flex: 1, minWidth: 0, minHeight: 32,
      padding: 0
    },
    focused: { borderColor: t.colors.focusRing, boxShadow: `0 0 0 1px ${t.colors.focusRing}` },
    list: { flex: 1, minHeight: 0 },
    sections: {
      paddingHorizontal: t.space.md, paddingVertical: t.space.xs, gap: t.space.xs + t.space.xxs
    },
    message: { ...t.type.small, color: t.colors.textTertiary, padding: t.space.sm },
    section: { gap: t.space.xxs },
    sectionTitle: {
      ...t.type.caption, fontWeight: '600', color: t.colors.textTertiary,
      paddingHorizontal: t.space.sm, paddingTop: t.space.sm, paddingBottom: t.space.xs
    },
    row: {
      flexDirection: 'row', alignItems: 'center', gap: t.space.sm,
      padding: t.space.sm, borderRadius: t.radius.md, minHeight: Math.max(36, t.hitTarget)
    },
    rowTitle: { ...t.type.small, color: t.colors.textPrimary, flex: 1 },
    rowTitleSelected: { fontWeight: '600' },
    selected: { backgroundColor: t.colors.surfaceSelected },
    pressed: { backgroundColor: t.colors.surfacePressed },
    footer: {
      padding: t.space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.colors.borderSubtle
    },
    settings: {
      flexDirection: 'row', alignItems: 'center', gap: t.space.sm + t.space.xxs,
      minHeight: Math.max(36, t.hitTarget), paddingHorizontal: t.space.sm, borderRadius: t.radius.md
    },
    settingsText: { ...t.type.small, color: t.colors.textSecondary }
  })
}
