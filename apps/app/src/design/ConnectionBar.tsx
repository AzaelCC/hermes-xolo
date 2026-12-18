// Design 0003 §6.7's banner as design 0005 §9's connection bar: full width, no radius, a
// borderSubtle line under it. The session screen owns which row shows and what its actions do.
import type { PropsWithChildren } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { decorative, Icon } from './icons'
import { useStyles, useTheme, type Theme } from './theme'
import { usePoliteAnnouncement } from './usePoliteAnnouncement'
import type { ColorRoles } from './tokens'

type Tone = 'info' | 'warning' | 'danger'

interface ConnectionBarProps {
  tone: Tone
  /** The visible row. A countdown may change it every second. */
  message: string
  /** What the live region says: the row, without the ticking countdown. */
  announcement: string
  /** A first connection shows a spinner instead of the alert glyph. */
  busy?: boolean
}

const ink = {
  info: 'textSecondary', warning: 'warningText', danger: 'dangerText'
} satisfies Record<Tone, keyof ColorRoles>

export function ConnectionBar({
  tone, message, announcement, busy = false, children
}: PropsWithChildren<ConnectionBarProps>) {
  const styles = useStyles(makeStyles)
  const { colors, fontScale } = useTheme()
  const alert = tone === 'danger'
  // At the largest text sizes the action would squeeze the message into a thin column.
  const stacked = children != null && fontScale >= 2
  const fill = tone === 'info' ? styles.info : tone === 'warning' ? styles.warning : styles.danger
  // VoiceOver ignores live regions; Android and the web use the hidden one below.
  usePoliteAnnouncement(announcement)

  return (
    <View style={[styles.bar, fill, stacked && styles.stacked]}>
      <View style={[styles.messageRow, stacked && styles.stackedMessageRow]}>
        {busy
          ? <ActivityIndicator size="small" color={colors.textAccent} {...decorative} />
          : <Icon name="alert" color={ink[tone]} size={16} />}
        <Text
          testID="connection-bar-message"
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.message, styles[`${tone}Text`]]}
        >
          {message}
        </Text>
        {/* The live region's text changes only when the row does, never with the countdown. */}
        <Text
          testID="connection-bar-announcement"
          role={alert ? 'alert' : 'status'}
          accessibilityLiveRegion={alert ? 'assertive' : 'polite'}
          style={styles.announcement}
        >
          {announcement}
        </Text>
      </View>
      {children}
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  bar: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm,
    minHeight: t.hitTarget, paddingHorizontal: t.space.lg, paddingVertical: t.space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.colors.borderSubtle
  },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  messageRow: { flexDirection: 'row', alignItems: 'center', gap: t.space.sm, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  stackedMessageRow: { alignItems: 'flex-start' },
  message: { ...t.type.small, flexGrow: 1, flexShrink: 1, flexBasis: 200 },
  // Visually hidden, still in the accessibility tree: the polite live region and the row's name.
  announcement: { position: 'absolute', width: 1, height: 1, overflow: 'hidden' },
  info: { backgroundColor: t.colors.surfaceSubtle },
  infoText: { color: t.colors.textSecondary },
  warning: { backgroundColor: t.colors.warningSurface },
  warningText: { color: t.colors.warningText },
  danger: { backgroundColor: t.colors.dangerSurface },
  dangerText: { color: t.colors.dangerText }
})
