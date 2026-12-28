// Throwaway prototype for #193: the `slide` and `shift` versions of opening a page and going back.
// A stack drawn in JavaScript over expo-router's state, because react-native-screens cannot drag its
// native transition with the system back gesture, or turn one around part way.
import { useIsFocused, withLayoutContext } from 'expo-router'
import { StackRouter, useNavigationBuilder } from 'expo-router/react-navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, {
  cancelAnimation, Easing, makeMutable, ReduceMotion, useAnimatedStyle, withTiming, type SharedValue
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { backProgressModule, type BackEvent } from '../../modules/back-progress'
import { useTheme } from '../design/theme'
import { useNavHeld } from './nav-hold'
import { whenContentReady } from './nav-ready'
import { useReduceMotion } from './reduce-motion'
import type { Variants } from './variants'

type NavVersion = Exclude<Variants['nav'], 'today'>

const VERSIONS = {
  /** `from` is where the page starts and a button back ends, as a part of the width. */
  slide: { from: 1, duration: 250, under: 0.25, dim: 0.35 },
  shift: { from: 0.2, duration: 200, under: 0, dim: 0.2 }
}
const CANCEL_MS = 150
const FADE_MS = 100
/** How long a session page may wait, off screen, for its first content. */
const CONTENT_CAP_MS = 100

/** Where a page is: `offset` in dp from its place, and how far it started. */
interface Motion {
  offset: SharedValue<number>
  opacity: SharedValue<number>
  from: number
  enter: boolean
  started: boolean
  /** Left by the gesture: it goes on to the edge instead of back to where it came from. */
  dragged: boolean
  createdAt: number
}

interface PageRecord {
  key: string
  name: string
  element: ReactNode
  motion: Motion
}

const decelerate = Easing.bezier(0.2, 0, 0, 1)
const timing = (duration: number) => ({ duration, easing: decelerate, reduceMotion: ReduceMotion.Never })

// A navigator of its own, and not expo-router's <Navigator>: only NavigationContent tells the
// screens drawn here whether they are the focused one.
function FeelNavigator({ version, children, screenOptions, id }: NavigatorProps) {
  const builder = useNavigationBuilder(StackRouter, { children, screenOptions, id } as never)
  const { NavigationContent } = builder
  return (
    <NavigationContent>
      <Pages version={version} builder={builder as unknown as Builder} />
    </NavigationContent>
  )
}

const Layout = withLayoutContext(FeelNavigator)

export function FeelStack({ version }: { version: NavVersion }) {
  return <Layout version={version} screenOptions={{ headerShown: false }} />
}

interface NavigatorProps {
  version: NavVersion
  children?: ReactNode
  screenOptions?: object
  id?: string
}

interface Builder {
  state: { index: number; routes: { key: string; name: string; state?: { index?: number } }[] }
  descriptors: Record<string, { render(): ReactNode } | undefined>
  navigation: { goBack(): void }
}

function Pages({ version, builder }: { version: NavVersion; builder: Builder }) {
  // Outside NavigationContent's own context: whether this navigator's screen is the one on top.
  const focused = useIsFocused()
  const { state, descriptors, navigation } = builder
  const { width } = useWindowDimensions()
  const reduce = useReduceMotion()
  const spec = VERSIONS[version]
  const records = useRef<PageRecord[]>([])
  const mounted = useRef(false)
  const [, redraw] = useState(0)

  const live = state.routes.slice(0, state.index + 1)
  const liveKeys = new Set(live.map(route => route.key))
  const previous = new Map(records.current.map(record => [record.key, record]))
  const next: PageRecord[] = live.map(route => {
    const old = previous.get(route.key)
    const element = descriptors[route.key]?.render() ?? old?.element
    if (old) return { ...old, element }
    const enter = mounted.current
    const from = width * spec.from
    return {
      key: route.key,
      name: route.name,
      element,
      motion: {
        // While it waits, one dp of it is on screen: a WebView wholly off screen does not paint.
        offset: makeMutable(enter && !reduce ? width - 1 : 0),
        opacity: makeMutable(enter && reduce ? 0.01 : 1),
        from,
        enter,
        started: !enter,
        dragged: false,
        createdAt: Date.now()
      }
    }
  })
  // Pages popped from the state stay until they have left.
  const closing = records.current.filter(record => !liveKeys.has(record.key))
  records.current = [...next, ...closing]
  const all = records.current
  useEffect(() => { mounted.current = true }, [])

  const remove = (key: string) => {
    records.current = records.current.filter(record => record.key !== key)
    redraw(count => count + 1)
  }

  const top = next[next.length - 1]
  const topRoute = live[live.length - 1]
  const childCanGoBack = (topRoute?.state?.index ?? 0) > 0
  const held = useNavHeld()
  const gesture = Platform.OS === 'android' && focused && next.length > 1 && !childCanGoBack && !held
  const latest = useRef({ top, reduce, navigation })
  latest.current = { top, reduce, navigation }

  useEffect(() => {
    if (!gesture || !backProgressModule) return
    const native = backProgressModule
    let startX: number | undefined
    let base = 0
    const subscription = native.addListener('onBack', (event: BackEvent) => {
      const { top: page, reduce: still, navigation: stack } = latest.current
      const motion = page?.motion
      if (!motion) return
      if (event.phase === 'start') {
        cancelAnimation(motion.offset)
        motion.started = true
        motion.opacity.value = 1
        startX = event.x
        base = motion.offset.value
      } else if (event.phase === 'progress') {
        if (still || startX === undefined || event.x === undefined) return
        const travel = event.edge === 'right' ? startX - event.x : event.x - startX
        motion.offset.value = base + Math.max(0, travel)
      } else if (event.phase === 'cancel') {
        startX = undefined
        motion.offset.value = withTiming(0, timing(CANCEL_MS))
      } else {
        motion.dragged = startX !== undefined
        startX = undefined
        stack.goBack()
      }
    })
    void native.setEnabled(true)
    return () => {
      subscription.remove()
      void native.setEnabled(false)
    }
  }, [gesture])

  return (
    <View style={styles.stack}>
      {all.map((record, index) => (
        <Page
          key={record.key}
          record={record}
          version={version}
          closing={!liveKeys.has(record.key)}
          covered={index < next.length - 1}
          above={all[index + 1]?.motion}
          width={width}
          reduce={reduce}
          onGone={remove}
        />
      ))}
    </View>
  )
}

interface PageProps {
  record: PageRecord
  version: NavVersion
  closing: boolean
  covered: boolean
  above: Motion | undefined
  width: number
  reduce: boolean
  onGone(key: string): void
}

function Page({ record, version, closing, covered, above, width, reduce, onGone }: PageProps) {
  const spec = VERSIONS[version]
  const { motion, key, name } = record
  const { colors } = useTheme()
  const { offset, opacity } = motion

  useEffect(() => {
    if (!motion.enter || motion.started) return
    let frame: number | undefined
    const start = () => {
      motion.started = true
      if (reduce) opacity.value = withTiming(1, timing(FADE_MS))
      else {
        offset.value = motion.from
        offset.value = withTiming(0, timing(spec.duration))
      }
    }
    if (!name.includes('[sessionId]')) {
      frame = requestAnimationFrame(start)
      return () => { if (frame !== undefined) cancelAnimationFrame(frame) }
    }
    return whenContentReady(CONTENT_CAP_MS, motion.createdAt, (waited, capped) => {
      console.log(`[xolo-feel] content ${capped ? 'capped' : 'ready'} after ${waited} ms (page made at ${motion.createdAt})`)
      start()
    })
  // Runs once for the page: a change of reduce motion does not replay its entry.
  }, [motion])

  useEffect(() => {
    if (!closing) return
    const gone = () => onGone(key)
    // Back before it ever showed.
    if (!motion.started) {
      gone()
      return
    }
    const done = (finished?: boolean) => {
      'worklet'
      if (finished) scheduleOnRN(gone)
    }
    if (reduce) opacity.value = withTiming(0, timing(FADE_MS), done)
    else {
      const target = motion.dragged ? width : motion.from
      offset.value = withTiming(target, timing(spec.duration), done)
    }
  }, [closing])

  const pageStyle = useAnimatedStyle(() => {
    const cover = above && !reduce
      ? Math.min(1, Math.max(0, 1 - above.offset.value / above.from)) * (above.opacity.value > 0.5 ? 1 : 0)
      : 0
    return {
      opacity: opacity.value,
      transform: [{ translateX: offset.value - spec.under * width * cover }]
    }
  }, [above, reduce, width, version])
  const dimStyle = useAnimatedStyle(() => {
    const cover = above && !reduce
      ? Math.min(1, Math.max(0, 1 - above.offset.value / above.from)) * (above.opacity.value > 0.5 ? 1 : 0)
      : 0
    return { opacity: spec.dim * cover }
  }, [above, reduce, version])

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.canvas }, pageStyle]}
      pointerEvents={closing ? 'none' : 'auto'}
      importantForAccessibility={closing || covered ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={closing || covered}
    >
      {record.element}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.dim, dimStyle]} />
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  stack: { flex: 1, overflow: 'hidden' },
  dim: { backgroundColor: 'black' }
})
