import { useId, type RefObject } from 'react'
import { StyleSheet, Text, View, type Animated } from 'react-native'
import { ActionRow, type ActionItem } from './ActionRow'
import type { ViewRef } from './focus'
import { Overlay, usePresentation, type Spotlight } from './Overlay'
import { useStyles, useTheme, type Theme } from './theme'

/** From this text scale up, the title may take three lines: cut to one it would hide which session this is. */
const largeText = 1.3

interface ActionSheetProps {
  visible: boolean
  /** The thing the actions are for, and the sheet's name. One line, three at large text sizes; the whole title is read out. */
  title: string
  caption?: string
  /** Why some items are disabled: under the title, and read out as each disabled item's hint. */
  reason?: string
  items: readonly ActionItem[]
  /** The thing itself, left lit where it is: design 0005 §7.1's message. Null while it is coming. */
  spotlight?: Spotlight | null
  /** The sheet's way in and out, to move that thing by. The sheet then leaves the way it came. */
  progress?: Animated.Value
  /** A sheet with `progress` has left the screen. */
  onClosed?(): void
  /** A finger caught a sheet with `progress` on its way out and kept it: show it again. */
  onReopen?(): void
  /** Where the sheet's edges come to rest, so the caller can keep that thing clear of it. */
  onPanelPlaced?(top: number, bottom: number): void
  /** The title only says which thing this is, so it is small and quiet, with no line under it. */
  quietTitle?: boolean
  /** What had focus when the sheet opened, so a screen reader lands back on it. */
  returnFocusTo?: RefObject<ViewRef | null>
  onClose(): void
}

/**
 * Design 0004 §12.2's action sheet: a row's actions on a phone, as a bottom sheet; a dialog on a
 * tablet and on desktop. Choosing an item closes the sheet and runs the item.
 */
export function ActionSheet({ visible, title, caption, reason, items, spotlight, progress, onPanelPlaced, onClosed, onReopen, quietTitle, returnFocusTo, onClose }: ActionSheetProps) {
  const styles = useStyles(makeStyles)
  const { fontScale } = useTheme()
  const titleId = useId()

  return (
    <Overlay
      visible={visible}
      presentation={usePresentation()}
      labelledBy={titleId}
      returnFocusTo={returnFocusTo}
      onRequestClose={onClose}
      spotlight={spotlight}
      progress={progress}
      onPanelPlaced={onPanelPlaced}
      onClosed={onClosed}
      onReopen={onReopen}
    >
      <View style={[styles.header, quietTitle && styles.quietHeader]}>
        <Text nativeID={titleId} accessibilityRole="header" numberOfLines={fontScale > largeText ? 3 : 1} style={quietTitle ? styles.quietTitle : styles.title}>{title}</Text>
        {!!caption && <Text style={styles.caption}>{caption}</Text>}
        {!!reason && <Text style={styles.reason}>{reason}</Text>}
      </View>
      <View style={styles.items}>
        {items.map(item => (
          <ActionRow
            key={item.key}
            item={item}
            size="sheet"
            reason={reason}
            onPress={() => {
              onClose()
              item.onSelect()
            }}
          />
        ))}
      </View>
    </Overlay>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  header: {
    gap: t.space.xxs, paddingHorizontal: t.space.sm, paddingBottom: t.space.sm, marginBottom: t.space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.colors.borderSubtle
  },
  quietHeader: { borderBottomWidth: 0, marginBottom: 0 },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  quietTitle: { ...t.type.caption, color: t.colors.textTertiary },
  caption: { ...t.type.caption, color: t.colors.textTertiary },
  reason: { ...t.type.small, color: t.colors.textTertiary },
  items: { gap: t.space.xs }
})
