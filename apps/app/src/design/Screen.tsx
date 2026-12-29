import {
  useContext, useEffect, useRef, useState, type ComponentRef, type PropsWithChildren, type ReactElement, type ReactNode
} from 'react'
import {
  AccessibilityInfo, FlatList, Platform, RefreshControl, ScrollView, StyleSheet, Text, View
} from 'react-native'
import { Button } from './Button'
import { IconButton } from './IconButton'
import { KeyboardDock, KeyboardInset } from './keyboard'
import { PageFocusContext } from './page-focus'
import { useStyles, useTheme, type Theme } from './theme'
import { useLastVisible } from './use-last-visible'
import { useRefreshShortcut } from './useRefreshShortcut'

/** Rows under the children, drawn as they come into view: for a list with no cap. */
interface ScreenList<Item> {
  items: readonly Item[]
  keyOf(item: Item): string
  render(item: Item): ReactElement
  /** What `onLastVisible` calls an item; undefined for one it does not report, such as a heading. */
  seenAs?(item: Item): string | undefined
  /** The last item on screen that `seenAs` names, as the user scrolls. */
  onLastVisible?(id: string): void
  /** Below the last item, always drawn. */
  footer?: ReactElement
}

interface ScreenProps<Item> {
  list?: ScreenList<Item>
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
  /** Docked under the content, and kept above the keyboard: the composer. */
  footer?: ReactNode
}

const MAX_TITLE_SCALE = 2

export function Screen<Item = never>({
  title, subtitle, largeTitle = false, back, actions, width = 'reading',
  scroll = true, refresh, surface = 'canvas', bar = true, footer, list, children
}: PropsWithChildren<ScreenProps<Item>>) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const large = bar && largeTitle && Platform.OS === 'ios'
  const centred = !theme.desktop && !large
  // Two equal rails keep the phone title centred. With no actions each is as wide as the back
  // control and the title gets the rest; actions share the bar with it.
  const shared = centred && actions !== undefined
  const rail = centred && (shared ? styles.rail : styles.backRail)
  const column = [styles.column, width !== 'full' && styles[width]]
  const desktopRefresh = theme.desktop && bar ? refresh : undefined
  const root = useRef<ComponentRef<typeof View>>(null)
  // The keyboard reports window coordinates and KeyboardAvoidingView lays out in its parent's, so
  // on iOS it needs to know how far down the window the screen starts.
  const [top, setTop] = useState(0)

  // A screen reader does not follow a page drawn over the last one by itself.
  const pageFocus = useContext(PageFocusContext)
  const heading = useRef<ComponentRef<typeof Text>>(null)
  useEffect(() => {
    if (pageFocus === 'top' && heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus')
  }, [pageFocus])

  useRefreshShortcut(desktopRefresh)
  const visible = useLastVisible<Item>(item => list?.seenAs?.(item), list?.onLastVisible)
  const refreshControl = !theme.desktop && refresh ? (
    <RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}
      tintColor={theme.colors.textTertiary} colors={[theme.colors.textTertiary]} />
  ) : undefined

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

  const body = list ? (
    <FlatList
      {...visible}
      style={styles.content}
      contentContainerStyle={[column, styles.listPadding]}
      data={list.items}
      keyExtractor={list.keyOf}
      renderItem={({ item }) => list.render(item)}
      ListHeaderComponent={<View style={styles.listHeader}>{content}</View>}
      ListFooterComponent={list.footer}
      keyboardShouldPersistTaps="handled"
      refreshControl={refreshControl}
      // Rows out of sight are mounted a batch at a time, and a batch during the slide drops its frames.
      windowSize={pageFocus === 'arriving' ? 1 : undefined}
    />
  ) : scroll ? (
    <ScrollView
      style={styles.content}
      contentContainerStyle={[column, styles.padded]}
      keyboardShouldPersistTaps="handled"
      refreshControl={refreshControl}
    >
      {content}
    </ScrollView>
  ) : (
    <View style={[styles.content, column, large && styles.padded]}>{content}</View>
  )

  return (
    <View
      ref={root}
      onLayout={footer ? () => root.current?.measureInWindow?.((_x, y) => setTop(y)) : undefined}
      style={[styles.screen, surface === 'subtle' && styles.subtle]}
    >
      {bar && (
        <View style={[styles.bar, theme.desktop && styles.desktopBar]}>
          <View style={[styles.controls, rail]}>
            {back && <IconButton icon="back" {...back} />}
          </View>
          <View style={[styles.heading, shared && styles.sharedHeading]}>
            {!large && (
              <Text ref={heading} accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={MAX_TITLE_SCALE}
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
          <View style={[styles.controls, styles.end, rail]}>
            {desktopRefresh && (
              <Button title="Refresh" variant="quiet" disabled={desktopRefresh.refreshing} onPress={desktopRefresh.onRefresh} />
            )}
            {actions}
          </View>
        </View>
      )}
      {footer ? (
        <KeyboardDock
          top={top}
          style={styles.content}
          body={scroll || list ? <KeyboardInset>{body}</KeyboardInset> : body}
          footerStyle={surface === 'subtle' ? styles.subtle : styles.footer}
          footer={footer}
        />
      ) : body}
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.colors.canvas },
  subtle: { backgroundColor: t.colors.surfaceSubtle },
  footer: { backgroundColor: t.colors.canvas },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: t.space.xs, minHeight: 56,
    padding: t.space.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.colors.borderSubtle
  },
  desktopBar: { paddingLeft: t.space.xl, paddingRight: t.space.md },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs },
  end: { justifyContent: 'flex-end' },
  rail: { flex: 1, minWidth: t.hitTarget },
  backRail: { width: t.hitTarget },
  heading: { flex: 1, minWidth: 0 },
  sharedHeading: { flex: 2 },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  centredText: { textAlign: 'center' },
  subtitle: { ...t.type.caption, color: t.colors.textTertiary, textAlign: 'center' },
  content: { flex: 1, minHeight: 0 },
  column: { width: '100%', alignSelf: 'center' },
  reading: { maxWidth: t.layout.readingWidth },
  form: { maxWidth: t.layout.formWidth },
  padded: { padding: t.space.lg, gap: t.space.lg },
  listPadding: { padding: t.space.lg },
  listHeader: { gap: t.space.lg, paddingBottom: t.space.lg },
  largeTitle: { ...t.type.largeTitle, color: t.colors.textPrimary, paddingTop: t.space.sm }
})
