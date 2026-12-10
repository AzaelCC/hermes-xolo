import { useEffect, type PropsWithChildren, type ReactNode } from 'react'
import { Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Button } from './Button'
import { IconButton } from './IconButton'
import { useStyles, useTheme, type Theme } from './theme'

interface ScreenProps {
  title: string
  subtitle?: string
  /** List screens show a large title below the bar on iOS. */
  largeTitle?: boolean
  back?: { label: string; onPress(): void; disabled?: boolean }
  actions?: ReactNode
  width?: 'reading' | 'form' | 'full'
  /** False when the content manages its own scrolling. */
  scroll?: boolean
  refresh?: { refreshing: boolean; onRefresh(): void }
  surface?: 'canvas' | 'subtle'
  bar?: boolean
}

const MAX_TITLE_SCALE = 2

export function Screen({
  title, subtitle, largeTitle = false, back, actions, width = 'reading',
  scroll = true, refresh, surface = 'canvas', bar = true, children
}: PropsWithChildren<ScreenProps>) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const large = bar && largeTitle && Platform.OS === 'ios'
  const centred = !theme.desktop && !large
  const column = [styles.column, width !== 'full' && styles[width]]
  const desktopRefresh = theme.desktop && bar ? refresh : undefined
  const onRefresh = desktopRefresh?.onRefresh
  const refreshing = desktopRefresh?.refreshing

  useEffect(() => {
    if (!onRefresh) return
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.shiftKey ||
          event.altKey || event.key.toLowerCase() !== 'r') return
      event.preventDefault()
      if (!event.repeat && !refreshing) onRefresh?.()
    }
    const hostWindow = window
    hostWindow.addEventListener('keydown', handleKey)
    return () => hostWindow.removeEventListener('keydown', handleKey)
  }, [onRefresh, refreshing])

  const content = (
    <>
      {large && (
        <Text accessibilityRole="header" maxFontSizeMultiplier={MAX_TITLE_SCALE} style={styles.largeTitle}>
          {title}
        </Text>
      )}
      {children}
    </>
  )

  return (
    <View style={[styles.screen, surface === 'subtle' && styles.subtle]}>
      {bar && (
        <View style={[styles.bar, theme.desktop && styles.desktopBar]}>
          <View style={[styles.controls, centred && styles.rail]}>
            {back && <IconButton icon="back" {...back} />}
          </View>
          <View style={[styles.heading, centred && styles.centredHeading]}>
            {!large && (
              <Text accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={MAX_TITLE_SCALE}
                style={[styles.title, centred && styles.centredText]}>
                {title}
              </Text>
            )}
            {!theme.desktop && !large && subtitle !== undefined && (
              <Text numberOfLines={1} maxFontSizeMultiplier={MAX_TITLE_SCALE} style={styles.subtitle}>
                {subtitle}
              </Text>
            )}
          </View>
          <View style={[styles.controls, styles.end, centred && styles.rail]}>
            {desktopRefresh && (
              <Button title="Refresh" variant="quiet" disabled={desktopRefresh.refreshing} onPress={desktopRefresh.onRefresh} />
            )}
            {actions}
          </View>
        </View>
      )}
      {scroll ? (
        <ScrollView
          style={styles.content}
          contentContainerStyle={[column, styles.padded]}
          keyboardShouldPersistTaps="handled"
          refreshControl={!theme.desktop && refresh ? (
            <RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}
              tintColor={theme.colors.textTertiary} colors={[theme.colors.textTertiary]} />
          ) : undefined}
        >
          {content}
        </ScrollView>
      ) : (
        <View style={[styles.content, column, large && styles.padded]}>{content}</View>
      )}
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.colors.canvas },
  subtle: { backgroundColor: t.colors.surfaceSubtle },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: t.space.xs, minHeight: 56,
    padding: t.space.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.colors.borderSubtle
  },
  desktopBar: { paddingLeft: t.space.xl, paddingRight: t.space.md },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs },
  end: { justifyContent: 'flex-end' },
  // Equal space for the two sets of controls keeps the phone title centred.
  rail: { flex: 1, minWidth: t.hitTarget },
  heading: { flex: 1, minWidth: 0 },
  centredHeading: { flex: 2, alignItems: 'stretch' },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  centredText: { textAlign: 'center' },
  subtitle: { ...t.type.caption, color: t.colors.textTertiary, textAlign: 'center' },
  content: { flex: 1, minHeight: 0 },
  column: { width: '100%', alignSelf: 'center' },
  reading: { maxWidth: t.layout.readingWidth },
  form: { maxWidth: t.layout.formWidth },
  padded: { padding: t.space.lg, gap: t.space.lg },
  largeTitle: { ...t.type.largeTitle, color: t.colors.textPrimary, paddingTop: t.space.sm }
})
