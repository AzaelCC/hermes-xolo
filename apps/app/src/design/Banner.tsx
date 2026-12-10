import type { PropsWithChildren } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useStyles, useTheme, type Theme } from './theme'
import { usePoliteAnnouncement } from './usePoliteAnnouncement'

type Tone = 'info' | 'warning' | 'danger'
type BannerProps = PropsWithChildren<{ tone?: Tone; message: string }>

export function Banner({ tone = 'info', message, children }: BannerProps) {
  const styles = useStyles(makeStyles)
  const { desktop } = useTheme()
  usePoliteAnnouncement(message)

  return (
    <View style={[styles.banner, styles[tone]]}>
      <Text
        accessibilityRole={tone === 'danger' ? 'alert' : 'text'}
        role={desktop && tone !== 'danger' ? 'status' : undefined}
        accessibilityLiveRegion="polite"
        style={[styles.message, styles[`${tone}Text`]]}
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
  message: { ...t.type.small, flexGrow: 1, flexShrink: 1, flexBasis: 200 },
  info: { backgroundColor: t.colors.surfaceSubtle },
  infoText: { color: t.colors.textPrimary },
  warning: { backgroundColor: t.colors.warningSurface },
  warningText: { color: t.colors.warningText },
  danger: { backgroundColor: t.colors.dangerSurface },
  dangerText: { color: t.colors.dangerText }
})
