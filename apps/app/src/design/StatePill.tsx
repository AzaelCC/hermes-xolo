import { StyleSheet, Text, View } from 'react-native'
import { useStyles, type Theme } from './theme'

/** A session's live state as a row shows it (design 0004 §12.2). */
export interface RowState {
  tone: 'neutral' | 'warning'
  label: string
  /** What the row's accessible name says for it. */
  name: string
}

// iOS's first accessibility size and Android's 150%: a row's age or state keeps the title's line
// below this, and takes its own line from it (design 0003 §7.2).
export const STACKED_META_AT = 1.5

interface StatePillProps {
  state: RowState
  /** The row is pressed, hovered or selected: the neutral pill's own fill would vanish into it. */
  raised: boolean
  /** The row has stacked its lines: the pill keeps its own width. */
  stacked: boolean
}

export function StatePill({ state, raised, stacked }: StatePillProps) {
  const styles = useStyles(makeStyles)
  const warning = state.tone === 'warning'

  return (
    <View style={[
      styles.pill, warning ? styles.warning : raised ? styles.raised : styles.neutral,
      stacked && styles.stacked
    ]}>
      <Text style={[styles.label, warning && styles.warningLabel]}>{state.label}</Text>
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  pill: {
    flexShrink: 0, paddingVertical: t.space.xxs, paddingHorizontal: t.space.sm, borderRadius: t.radius.full
  },
  stacked: { alignSelf: 'flex-start' },
  neutral: { backgroundColor: t.colors.surfacePressed },
  raised: { backgroundColor: t.colors.surfaceRaised },
  warning: { backgroundColor: t.colors.warningSurface },
  label: { ...t.type.caption, fontWeight: '600', color: t.colors.textSecondary },
  warningLabel: { color: t.colors.warningText }
})
