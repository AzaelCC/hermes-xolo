import type { PropsWithChildren } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useStyles, useTheme, type Theme } from './theme'
import { usePoliteAnnouncement } from './usePoliteAnnouncement'

type Tone = 'info' | 'warning' | 'danger'
type BannerProps = PropsWithChildren<{ tone?: Tone; message: string }>

export function Banner({ tone = 'info', message, children }: BannerProps) {
  const styles = useStyles(makeStyles)
  const { desktop, fontScale } = useTheme()
  const stackActions = children != null && fontScale >= 2
  usePoliteAnnouncement(message)

  return (
    <View style={[styles.banner, styles[tone], stackActions && styles.stacked]}>
      <Text
        accessibilityRole={tone === 'danger' ? 'alert' : 'text'}
        role={desktop && tone !== 'danger' ? 'status' : undefined}
        accessibilityLiveRegion="polite"
        style={[styles.message, styles[`${tone}Text`], stackActions && styles.stackedMessage]}
      >
        {message}
      </Text>
      {children}
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  banner: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm,
    borderRadius: t.radius.chip, paddingHorizontal: t.space.lg, paddingVertical: t.space.md
  },
  stacked: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' },
  stackedMessage: { flexBasis: 'auto', flexGrow: 0 },
  message: { ...t.type.small, flexGrow: 1, flexShrink: 1, flexBasis: 200 },
  info: { backgroundColor: t.colors.surfaceSubtle },
  infoText: { color: t.colors.textPrimary },
  warning: { backgroundColor: t.colors.warningSurface },
  warningText: { color: t.colors.warningText },
  danger: { backgroundColor: t.colors.dangerSurface },
  dangerText: { color: t.colors.dangerText }
})
