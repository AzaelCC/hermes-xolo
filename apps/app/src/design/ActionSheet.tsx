import { useId, type RefObject } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ActionRow, type ActionItem } from './ActionRow'
import type { ViewRef } from './focus'
import { Overlay, usePresentation } from './Overlay'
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
  /** What had focus when the sheet opened, so a screen reader lands back on it. */
  returnFocusTo?: RefObject<ViewRef | null>
  onClose(): void
}

/**
 * Design 0004 §12.2's action sheet: a row's actions on a phone, as a bottom sheet; a dialog on a
 * tablet and on desktop. Choosing an item closes the sheet and runs the item.
 */
export function ActionSheet({ visible, title, caption, reason, items, returnFocusTo, onClose }: ActionSheetProps) {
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
    >
      <View style={styles.header}>
        <Text nativeID={titleId} accessibilityRole="header" numberOfLines={fontScale > largeText ? 3 : 1} style={styles.title}>{title}</Text>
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
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  caption: { ...t.type.caption, color: t.colors.textTertiary },
  reason: { ...t.type.small, color: t.colors.textTertiary },
  items: { gap: t.space.xs }
})
