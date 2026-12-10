import { useState } from 'react'
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { Button } from './Button'
import { Icon } from './icons'
import { useStyles, useTheme, type Theme } from './theme'

// Metro uses static requires for bundled image assets.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const inkMark = require('../../../../docs/design/0003-design-language/mark.jpg') as number
// eslint-disable-next-line @typescript-eslint/no-require-imports
const whiteMark = require('../../../../docs/design/0003-design-language/mark-white.jpg') as number

export interface SidebarSession {
  id: string
  title: string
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
  onSelectSession(id: string): void
  onSettings(): void
}

export function Sidebar({
  hostName, connected, today, earlier, selectedId, onSwitchHost, onNewSession, onSelectSession, onSettings
}: SidebarProps) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const [searchFocused, setSearchFocused] = useState(false)
  const status = connected ? 'Connected' : 'Offline'
  const desktopMark = theme.desktop ? { dataSet: { xoloHostMark: theme.scheme } } : {}
  const desktopEdge = theme.desktop ? { dataSet: { xoloFocusEdge: true } } : {}

  return (
    <View style={styles.sidebar}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Switch host, ${hostName}, ${status}`}
          onPress={onSwitchHost}
          style={({ pressed }) => [styles.host, pressed && styles.pressed]}
        >
          <View {...desktopMark} aria-hidden>
            <Image
              source={theme.scheme === 'light' ? inkMark : whiteMark}
              resizeMode="contain"
              style={styles.mark}
            />
          </View>
          <View style={styles.hostText}>
            <Text numberOfLines={1} style={styles.hostName}>{hostName}</Text>
            <View style={styles.status}>
              <View style={[styles.dot, connected && styles.connected]} />
              <Text style={styles.secondaryText}>{status}</Text>
            </View>
          </View>
          <Icon name="chevronDown" color="textTertiary" size={16} />
        </Pressable>
        <Button title="New session" icon="plus" variant="secondary" block onPress={onNewSession} />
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
      <ScrollView style={styles.list} contentContainerStyle={styles.sections} keyboardShouldPersistTaps="handled">
        <SessionSection title="Today" sessions={today} selectedId={selectedId} onSelect={onSelectSession} styles={styles} />
        <SessionSection title="Earlier" sessions={earlier} selectedId={selectedId} onSelect={onSelectSession} styles={styles} />
      </ScrollView>
      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Settings"
          onPress={onSettings}
          style={({ pressed }) => [styles.settings, pressed && styles.pressed]}
        >
          <Icon name="settings" color="textSecondary" size={16} />
          <Text style={styles.settingsText}>Settings</Text>
        </Pressable>
      </View>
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
  const { id, title, age } = session

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${age}`}
      accessibilityState={{ selected }}
      onPress={() => onSelect(id)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.row, selected && styles.selected, !selected && (pressed || hovered) && styles.pressed
      ]}
    >
      <Text numberOfLines={1} style={[styles.rowTitle, selected && styles.rowTitleSelected]}>{title}</Text>
      <Text style={styles.secondaryText}>{age}</Text>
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
      minHeight: 40, paddingHorizontal: t.space.sm, borderRadius: t.radius.md,
      backgroundColor: t.colors.surfaceSubtle
    },
    mark: { width: 24, height: 24 },
    hostText: { flex: 1, minWidth: 0 },
    hostName: { ...t.type.small, fontWeight: '600', color: t.colors.textPrimary },
    status: { flexDirection: 'row', alignItems: 'center', gap: t.space.xs },
    dot: { width: 6, height: 6, borderRadius: t.radius.full, backgroundColor: t.colors.textTertiary },
    connected: { backgroundColor: t.colors.accentFill },
    secondaryText: { ...t.type.caption, color: t.colors.textTertiary, flexShrink: 0 },
    search: {
      flexDirection: 'row', alignItems: 'center', gap: t.space.sm, minHeight: 34,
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
    section: { gap: t.space.xxs },
    sectionTitle: {
      ...t.type.caption, fontWeight: '600', color: t.colors.textTertiary,
      paddingHorizontal: t.space.sm, paddingTop: t.space.sm, paddingBottom: t.space.xs
    },
    row: {
      flexDirection: 'row', alignItems: 'center', gap: t.space.sm,
      padding: t.space.sm, borderRadius: t.radius.md, minHeight: 36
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
      minHeight: 36, paddingHorizontal: t.space.sm, borderRadius: t.radius.md
    },
    settingsText: { ...t.type.small, color: t.colors.textSecondary }
  })
}
