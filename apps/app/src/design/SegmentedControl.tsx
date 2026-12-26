import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useStyles, useTheme, type Theme } from './theme'
import { typeScale } from './tokens'

interface SegmentedControlProps<Value extends string> {
  /** The tab list's accessible name. */
  label: string
  options: readonly { value: Value; label: string }[]
  value: Value
  onChange(value: Value): void
}

// Design 0004 §12.2: the track's inset and the least height of a tab. A tab grows with its text, and
// takes a line of its own when the labels no longer fit side by side, so no word is split.
const TRACK_INSET = 3
const TAB_HEIGHT = { desktop: 28, phone: 32 }

/** Two or more views of one thing, one of them shown. */
export function SegmentedControl<Value extends string>({ label, options, value, onChange }: SegmentedControlProps<Value>) {
  const theme = useTheme()
  const styles = useStyles(makeStyles)
  const minHeight = theme.desktop ? TAB_HEIGHT.desktop : TAB_HEIGHT.phone
  const extraTarget = Math.max(0, (theme.hitTarget - minHeight) / 2)

  // The track's corners stay round one tab's, so they still fit when the tabs stack.
  const oneLine = Math.max(minHeight, typeScale.body.lineHeight * theme.fontScale + 2 * theme.space.xxs)

  return (
    <View accessibilityRole="tablist" accessibilityLabel={label}
      style={[styles.track, { borderRadius: oneLine / 2 + TRACK_INSET }]}>
      {options.map(option => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            // react-native-web drops `accessibilityState.selected`.
            aria-selected={selected}
            hitSlop={{ top: extraTarget, bottom: extraTarget }}
            onPress={() => onChange(option.value)}
            // react-native-web presses a tab on Enter, but on Space only a button.
            onKeyDown={theme.desktop ? event => {
              if (event.nativeEvent.key !== ' ') return
              event.preventDefault()
              onChange(option.value)
            } : undefined}
            style={[styles.tab, { minHeight }, selected && styles.selected]}
          >
            <Text style={[styles.label, selected && styles.selectedLabel]}>{option.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  track: {
    flexDirection: 'row', flexWrap: 'wrap', gap: t.space.xxs, padding: TRACK_INSET,
    backgroundColor: t.colors.surfacePressed
  },
  tab: {
    flexGrow: 1, flexShrink: 1, flexBasis: 'auto', alignItems: 'center', justifyContent: 'center', paddingHorizontal: t.space.sm,
    paddingVertical: t.space.xxs, borderRadius: t.radius.full
  },
  selected: { backgroundColor: t.colors.surfaceRaised },
  label: { ...t.type.body, color: t.colors.textPrimary, textAlign: 'center' },
  selectedLabel: { fontWeight: t.type.bodyStrong.fontWeight }
})
