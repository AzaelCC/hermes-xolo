import { StyleSheet, View } from 'react-native'
import { useStyles, type Theme } from './theme'

/** Three rows in outline, while a list has nothing cached to show (design 0004 §12.3). */
export function PlaceholderRows({ label }: { label: string }) {
  const styles = useStyles(makeStyles)
  return (
    <View accessible role="status" accessibilityLabel={label} style={styles.rows}>
      {[0, 1, 2].map(row => (
        <View key={row} style={styles.row}>
          <View style={[styles.bar, styles.title]} />
          <View style={styles.bar} />
        </View>
      ))}
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  rows: { gap: t.space.xxs },
  row: { padding: t.space.md, gap: t.space.sm, minHeight: t.hitTarget, justifyContent: 'center' },
  bar: { height: t.space.md, borderRadius: t.radius.full, backgroundColor: t.colors.surfacePressed },
  title: { width: '60%' }
})
