import { StyleSheet, Text, View } from 'react-native'
import { Banner } from './Banner'
import { Button } from './Button'
import { useStyles, type Theme } from './theme'

export interface MoreRows {
  loading: boolean
  failed: boolean
  onRetry(): void
  /** What the failure says, naming what the list holds. */
  failure: string
}

/** What the end of a paged list says while its next page loads or after it failed (design 0004 §4.3). */
export function ListEnd({ loading, failed, onRetry, failure }: MoreRows) {
  const styles = useStyles(makeStyles)
  if (failed) {
    return (
      <Banner tone="danger" message={failure}>
        <Button title="Retry" onPress={onRetry} />
      </Banner>
    )
  }
  if (!loading) return null
  return (
    <View style={styles.loading}>
      <Text accessibilityLiveRegion="polite" style={styles.text}>Loading more…</Text>
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  loading: { padding: t.space.md, alignItems: 'center' },
  text: { ...t.type.small, color: t.colors.textTertiary }
})
