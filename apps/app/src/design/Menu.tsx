import { Fragment, useEffect, useRef, useState, type RefObject } from 'react'
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import { ActionRow, type ActionItem } from './ActionRow'
import { useReturnFocus, type ViewRef } from './focus'
import { ModalLayer } from './ModalLayer'
import { placeMenu, type Rect, type Size } from './place-menu'
import { useStyles, useTheme, type Theme } from './theme'

interface MenuProps {
  visible: boolean
  /** The menu's accessible name. */
  label: string
  /** The control that opened it: the menu sits under it, and focus goes back to it on close. */
  anchor: RefObject<ViewRef | null>
  items: readonly ActionItem[]
  /** Why the disabled items are, read out as their hint. */
  reason?: string
  onClose(): void
}

/**
 * Design 0004 §12.2's menu: a row's actions on desktop. Arrow keys, Home and End move between the
 * items, Space or Enter chooses one, and Escape closes it. Choosing an item closes the menu in the
 * same update that runs the item; focus is back on the trigger before anything the item opens
 * takes it.
 */
export function Menu({ visible, label, anchor, items, reason, onClose }: MenuProps) {
  useReturnFocus(visible, anchor)
  return (
    <ModalLayer visible={visible} onRequestClose={onClose}>
      <MenuPanel label={label} anchor={anchor} items={items} reason={reason} onClose={onClose} />
    </ModalLayer>
  )
}

const GAP = 4
const MARGIN = 8

/** The next item that is not disabled, wrapping round; -1 when every item is. */
function nextEnabled(items: readonly ActionItem[], from: number, step: 1 | -1): number {
  const count = items.length
  for (let travelled = 1; travelled <= count; travelled++) {
    const index = (((from + step * travelled) % count) + count) % count
    if (!items[index]?.disabled) return index
  }
  return -1
}

function MenuPanel({ label, anchor, items, reason, onClose }: Omit<MenuProps, 'visible'>) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const screen = useWindowDimensions()
  const [anchorRect, setAnchorRect] = useState<Rect>()
  const [size, setSize] = useState<Size>()
  const [active, setActive] = useState(() => nextEnabled(items, -1, 1))
  const rows = useRef<(ViewRef | null)[]>([])

  useEffect(() => {
    const node = anchor.current
    if (node) node.measureInWindow((x, y, width, height) => setAnchorRect({ x, y, width, height }))
    else setAnchorRect({ x: 0, y: 0, width: 0, height: 0 })
  }, [anchor])

  const place = anchorRect && size ? placeMenu(anchorRect, size, screen, GAP, MARGIN) : undefined

  function choose(item: ActionItem): void {
    onClose()
    item.onSelect()
  }

  function activate(index: number): void {
    if (index < 0) return
    setActive(index)
    rows.current[index]?.focus()
  }

  const semantics = theme.desktop ? { role: 'menu' as const, 'aria-label': label } : {}

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable accessible={false} tabIndex={-1} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View
        {...semantics}
        onLayout={event => setSize(event.nativeEvent.layout)}
        onKeyDown={event => {
          const { key } = event.nativeEvent
          const handled = (to: number) => {
            event.preventDefault()
            activate(to)
          }
          if (key === 'ArrowDown') handled(nextEnabled(items, active, 1))
          else if (key === 'ArrowUp') handled(nextEnabled(items, active, -1))
          else if (key === 'Home') handled(nextEnabled(items, -1, 1))
          else if (key === 'End') handled(nextEnabled(items, items.length, -1))
          // For a hardware keyboard on native: on the web the layer has already closed on Escape.
          else if (key === 'Escape') onClose()
          else if (key === ' ') {
            // react-native-web's own press handling covers Enter, but not Space on a menu item.
            const item = items[active]
            if (item && !item.disabled) {
              event.preventDefault()
              choose(item)
            }
          }
        }}
        style={[styles.menu, { left: place?.left ?? 0, top: place?.top ?? 0, opacity: place ? 1 : 0 }]}
      >
        {items.map((item, index) => (
          <Fragment key={item.key}>
            {item.destructive && index > 0 && !items[index - 1]?.destructive && <View style={styles.separator} />}
            <ActionRow
              ref={node => { rows.current[index] = node }}
              item={item}
              size="menu"
              reason={reason}
              tabIndex={theme.desktop ? (index === active ? 0 : -1) : undefined}
              onPress={() => choose(item)}
              onActive={() => activate(index)}
            />
          </Fragment>
        ))}
      </View>
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  menu: {
    position: 'absolute', minWidth: 200, maxWidth: 320, padding: t.space.xs, backgroundColor: t.colors.surfaceRaised,
    borderWidth: 1, borderColor: t.colors.borderSubtle, borderRadius: t.radius.md, boxShadow: t.elevation.overlay
  },
  separator: { height: 1, marginVertical: t.space.xs, backgroundColor: t.colors.borderSubtle }
})
