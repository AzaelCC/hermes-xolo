import { useId, type ReactNode, type RefObject } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { ViewRef } from './focus'
import { Icon } from './icons'
import { Overlay, usePresentation } from './Overlay'
import { useStyles, type Theme } from './theme'
import { usePoliteAnnouncement } from './usePoliteAnnouncement'

interface DialogProps {
  visible: boolean
  title: string
  text?: string
  /** What goes between the text and the actions: a field, for the rename sheet. */
  children?: ReactNode
  /** What went wrong, in `dangerText` above the actions. The dialog stays open. */
  error?: string
  /** `Button`s, the safe one first: `secondary` for it, `primary` or `danger` for the one that acts. */
  actions: ReactNode
  /** Destroys something: an `alertdialog` on the web, an alert on a phone. */
  destructive?: boolean
  /** A bottom sheet on a phone, where a confirmation is centred. On a tablet and on desktop both are dialogs. */
  phoneSheet?: boolean
  returnFocusTo?: RefObject<ViewRef | null>
  /** The scrim, the Android back button and Escape. A dialog that is busy ignores it. */
  onDismiss(): void
}

/** Design 0003 §6.8's dialog, with the error slot of design 0004 §12.2. */
export function Dialog({
  visible, title, text, children, error, actions, destructive = false, phoneSheet = false, returnFocusTo, onDismiss
}: DialogProps) {
  const styles = useStyles(makeStyles)
  const titleId = useId()
  const textId = useId()
  const presentation = usePresentation()
  usePoliteAnnouncement(error)

  return (
    <Overlay
      visible={visible}
      presentation={phoneSheet ? presentation : 'dialog'}
      role={destructive ? 'alertdialog' : 'dialog'}
      labelledBy={titleId}
      describedBy={text ? textId : undefined}
      returnFocusTo={returnFocusTo}
      footer={<View style={styles.actions}>{actions}</View>}
      onRequestClose={onDismiss}
    >
      <View style={styles.body}>
        <Text nativeID={titleId} accessibilityRole="header" style={styles.title}>{title}</Text>
        {!!text && <Text nativeID={textId} style={styles.text}>{text}</Text>}
        {children}
        {error !== undefined && (
          <View style={styles.error}>
            <View style={styles.errorGlyph}><Icon name="warning" color="dangerText" size={16} /></View>
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.errorText}>{error}</Text>
          </View>
        )}
      </View>
    </Overlay>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  body: { gap: t.space.md },
  title: { ...t.type.title, color: t.colors.textPrimary },
  text: { ...t.type.body, color: t.colors.textSecondary },
  error: { flexDirection: 'row', alignItems: 'flex-start', gap: t.space.sm },
  // The glyph is 16 dp beside a 20 dp line: it sits level with the first line's middle.
  errorGlyph: { paddingTop: t.space.xxs },
  errorText: { ...t.type.small, color: t.colors.dangerText, flex: 1, flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: t.space.sm, paddingTop: t.space.md + t.space.sm }
})
