// Throwaway prototype for #193: switches which version of each moment the app plays, live.
import { router, usePathname } from 'expo-router'
import { useSyncExternalStore } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { SegmentedControl } from '../design/SegmentedControl'
import { useStyles, type Theme } from '../design/theme'
import { variants, useVariants, type Variants } from './variants'

const CHOICES: {
  [Key in keyof Variants]: { title: string; note: string; options: { value: Variants[Key]; label: string }[] }
} = {
  nav: {
    title: 'Opening a session and going back',
    note: 'Today also brings back today’s keyboard. Changing this returns to the session list.',
    options: [{ value: 'slide', label: 'Slide' }, { value: 'shift', label: 'Shift' }, { value: 'today', label: 'Today' }]
  },
  steps: {
    title: 'The steps of a turn',
    note: 'Where you look at what it did.',
    options: [
      { value: 'fold', label: 'Fold' }, { value: 'sheet', label: 'Sheet' },
      { value: 'settle', label: 'Settle' }, { value: 'today', label: 'Today' }
    ]
  },
  send: {
    title: 'Sending a message',
    note: 'How your text arrives and the reply appears.',
    options: [{ value: 'fly', label: 'Fly' }, { value: 'rise', label: 'Rise' }, { value: 'today', label: 'Today' }]
  }
}

function Choice<Key extends keyof Variants>({ name }: { name: Key }) {
  const current = useVariants()
  const path = usePathname()
  const change = (value: Variants[Key]) => {
    const set = () => variants.set({ [name]: value } as Partial<Variants>)
    // Swapping navigators under an open session leaves its WebView blank: leave the session first.
    const session = /^\/sessions\/([^/]+)\/[^/]+$/.exec(path)
    if (name !== 'nav' || !session) {
      set()
      return
    }
    router.dismissTo({ pathname: '/sessions/[hostId]', params: { hostId: session[1]! } })
    setTimeout(set, 500)
  }
  const styles = useStyles(makeStyles)
  const { title, note, options } = CHOICES[name]
  return (
    <View style={styles.choice}>
      <Text style={styles.title}>{title}</Text>
      <SegmentedControl<Variants[Key]>
        label={title}
        value={current[name]}
        options={options}
        onChange={change}
      />
      <Text style={styles.note}>{note}</Text>
    </View>
  )
}

// Open state lives outside React: switching the navigation version remounts the screens, and the
// panel must stay up through it.
let open = false
const listeners = new Set<() => void>()
function setOpen(next: boolean) {
  open = next
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function LabButton() {
  const styles = useStyles(makeStyles)
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Lab" style={styles.button} onPress={() => setOpen(true)}>
      <Text style={styles.buttonText} maxFontSizeMultiplier={1.3}>Lab</Text>
    </Pressable>
  )
}

/** Drawn once, by the root layout. */
export function LabPanel() {
  const shown = useSyncExternalStore(subscribe, () => open)
  const styles = useStyles(makeStyles)
  if (!shown) return null
  return (
    <Modal transparent animationType="none" statusBarTranslucent navigationBarTranslucent
      onRequestClose={() => setOpen(false)}>
      <Pressable accessibilityLabel="Close Lab" style={styles.scrim} onPress={() => setOpen(false)} />
      <View style={styles.panel}>
        <Choice name="nav" />
        <Choice name="steps" />
        <Choice name="send" />
        <Pressable accessibilityRole="button" style={styles.done} onPress={() => setOpen(false)}>
          <Text style={styles.buttonText}>Done</Text>
        </Pressable>
      </View>
    </Modal>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  button: { width: t.hitTarget, height: t.hitTarget, alignItems: 'center', justifyContent: 'center' },
  buttonText: { ...t.type.bodyStrong, color: t.colors.textSecondary },
  // eslint-disable-next-line no-restricted-syntax -- throwaway
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  panel: {
    backgroundColor: t.colors.canvas, padding: t.space.lg, paddingBottom: t.space.xxl, gap: t.space.lg,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.colors.borderSubtle
  },
  choice: { gap: t.space.xs },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  note: { ...t.type.caption, color: t.colors.textTertiary },
  done: { minHeight: t.hitTarget, alignItems: 'center', justifyContent: 'center' }
})
