import { StyleSheet, Text, View } from 'react-native'
import { Mark } from './Mark'
import { useStyles, type Theme } from './theme'

/** Nothing to show yet: the mark over a line that says so (DESIGN.md rule 10). */
export function EmptyState({ message }: { message: string }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.empty}>
      <Mark size={48} />
      <Text style={styles.message}>{message}</Text>
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: t.space.md, padding: t.space.xl },
  message: { ...t.type.body, color: t.colors.textSecondary, textAlign: 'center' }
})
