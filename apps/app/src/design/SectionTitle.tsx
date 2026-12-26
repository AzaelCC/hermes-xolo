import { StyleSheet, Text } from 'react-native'
import { useStyles, type Theme } from './theme'

/** The heading over a group of rows: Today, Earlier (design 0004 §4.1). */
export function SectionTitle({ title }: { title: string }) {
  const styles = useStyles(makeStyles)
  return <Text accessibilityRole="header" style={styles.title}>{title}</Text>
}

const makeStyles = (t: Theme) => StyleSheet.create({
  title: {
    ...t.type.caption, fontWeight: '600', color: t.colors.textTertiary,
    paddingHorizontal: t.space.sm, paddingTop: t.space.sm, paddingBottom: t.space.xs
  }
})
