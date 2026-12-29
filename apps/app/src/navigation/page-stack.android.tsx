// The page stack on Android, drawn here over expo-router's own state, because react-native-screens
// cannot move its transition with the system's back gesture or turn one round part way (ADR 0015,
// design 0003 §4.8). It is one navigator at every width: a wide window only stops the motion.
import { StackRouter, useIsFocused, withLayoutContext } from 'expo-router'
import { useNavigationBuilder } from 'expo-router/react-navigation'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Keyboard, StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, {
  Easing, makeMutable, ReduceMotion, useAnimatedStyle, useEvent, useSharedValue, withTiming, cancelAnimation,
  type SharedValue
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { BackGestureView, type BackGestureEvent, type BackGestureViewProps } from '../../modules/back-gesture'
import { PageFocusContext, useTheme, type PageFocus } from '../design'
import { bezierPoints } from '../design/easing'

/** How far a covered page stands to the left, as a part of the width, and how dark it gets. */
const UNDER_SHIFT = 0.25
const UNDER_DIM = 0.35

/** Where a page is. Both are shared values, so that the finger moves them without JavaScript. */
interface Motion {
  /** 0 in its place, 1 a whole width to the right. A fraction, so that it survives a rotation. */
  position: SharedValue<number>
  opacity: SharedValue<number>
}

interface Page {
  key: string
  element: ReactNode
  motion: Motion
  /** Here since the stack was made, so it has no way in. */
  initial: boolean
}

interface Stack {
  state: { index: number; routes: { key: string; state?: { index?: number } }[] }
  descriptors: Record<string, { render(): ReactNode } | undefined>
  navigation: { goBack(): void }
}

interface NavigatorProps {
  children?: ReactNode
  screenOptions?: object
  id?: string
}

function Navigator({ children, screenOptions, id }: NavigatorProps) {
  const builder = useNavigationBuilder(StackRouter, { children, screenOptions, id } as never)
  const { NavigationContent } = builder
  // Outside NavigationContent: whether this navigator's own page is the one on top of its parent.
  const focused = useIsFocused()
  return (
    <NavigationContent>
      <Pages stack={builder as unknown as Stack} focused={focused} />
    </NavigationContent>
  )
}

const Layout = withLayoutContext(Navigator)

export function PageStack() {
  return <Layout screenOptions={{ headerShown: false }} />
}

function Pages({ stack, focused }: { stack: Stack; focused: boolean }) {
  const { state, descriptors, navigation } = stack
  const { layout, reduceMotion } = useTheme()
  const wide = useWindowDimensions().width >= layout.wideBreakpoint
  const moves = !wide && !reduceMotion
  const fades = !wide && reduceMotion
  const [, redraw] = useState(0)
  const pages = useRef<Page[]>([])
  const made = useRef(false)

  // The state's pages, and those it has dropped that are still on their way out, each where it was.
  const live = state.routes.slice(0, state.index + 1)
  const top = live[live.length - 1]
  const known = new Set(pages.current.map(page => page.key))
  pages.current = [
    ...pages.current.map(page => ({ ...page, element: descriptors[page.key]?.render() ?? page.element })),
    ...live.filter(route => !known.has(route.key)).map(route => ({
      key: route.key,
      element: descriptors[route.key]?.render(),
      motion: {
        position: makeMutable(made.current && moves ? 1 : 0),
        opacity: makeMutable(made.current && fades ? 0 : 1)
      },
      initial: !made.current
    }))
  ]
  const keys = new Set(live.map(route => route.key))
  // The pages over the last one still in the state are all on their way out.
  const lastKept = pages.current.reduce((last, page, index) => keys.has(page.key) ? index : last, -1)

  useEffect(() => { made.current = true }, [])
  // The keyboard belongs to the page that is being left.
  const last = useRef(top?.key)
  useEffect(() => {
    if (last.current === top?.key) return
    last.current = top?.key
    Keyboard.dismiss()
  }, [top?.key])

  const drop = (gone: (page: Page, index: number) => boolean) => {
    const next = pages.current.filter((page, index) => !gone(page, index))
    if (next.length === pages.current.length) return
    pages.current = next
    redraw(count => count + 1)
  }

  return (
    <View style={styles.stack}>
      {pages.current.map((page, index) => (
        <PageView
          key={page.key}
          page={page}
          above={pages.current[index + 1]?.motion}
          closing={!keys.has(page.key)}
          onTop={page.key === top?.key}
          leaves={index > lastKept}
          // A page further in takes the gesture while it has one of its own to go back from.
          takesBack={moves && focused && page.key === top?.key && live.length > 1 && !top.state?.index}
          moves={moves}
          fades={fades}
          onBack={() => { navigation.goBack() }}
          // What is under an arrived page and no longer in the state has nothing left to show.
          onArrived={() => drop((other, at) => at < pages.current.findIndex(p => p.key === page.key) &&
            !keys.has(other.key))}
          onGone={() => drop(other => other.key === page.key)}
        />
      ))}
    </View>
  )
}

interface PageViewProps {
  page: Page
  above: Motion | undefined
  closing: boolean
  onTop: boolean
  /** Closing, with no page that stays drawn over it. */
  leaves: boolean
  takesBack: boolean
  moves: boolean
  fades: boolean
  onBack(): void
  onArrived(): void
  onGone(): void
}

function PageView({
  page, above, closing, onTop, leaves, takesBack, moves, fades, onBack, onArrived, onGone
}: PageViewProps) {
  const { position, opacity } = page.motion
  const { colors, motion } = useTheme()
  const { width } = useWindowDimensions()
  const [arrived, setArrived] = useState(page.initial)

  const easing = Easing.bezier(...bezierPoints(motion.easing))
  // Reduce motion is this file's to handle: Reanimated's own would zero the fade too.
  const timing = (duration: number) => ({ duration, easing, reduceMotion: ReduceMotion.Never })
  const travel = timing(motion.duration('travel', 'move'))
  const back = timing(motion.duration('quick', 'move'))
  const fade = timing(motion.duration('fast', 'fade'))

  // The callbacks an animation or the gesture ends in are called later, from another runtime: these
  // stay the same ones and read what is current.
  const current = useRef({ closing, onTop, onBack, onArrived, onGone })
  current.current = { closing, onTop, onBack, onArrived, onGone }
  const [ends] = useState(() => ({
    arrive() {
      if (current.current.closing) return
      setArrived(true)
      current.current.onArrived()
    },
    leave() {
      if (current.current.closing) current.current.onGone()
    },
    commit() {
      // A push during the swipe put another page on top: that one is not what was swiped away.
      if (current.current.onTop && !current.current.closing) current.current.onBack()
    }
  }))

  const arriveWhenDone = (finished?: boolean) => {
    'worklet'
    if (finished) scheduleOnRN(ends.arrive)
  }

  // The way in. It is taken once: what changes later is handled below.
  useEffect(() => {
    if (page.initial) return
    if (position.value > 0) position.value = withTiming(0, travel, arriveWhenDone)
    else if (opacity.value < 1) opacity.value = withTiming(1, fade, arriveWhenDone)
    else ends.arrive()
  }, [])

  // The way out, from wherever it is. A page with one over it that stays is left to be covered; pages
  // that leave together all move, so that none is left standing under the one that went first.
  useEffect(() => {
    if (!leaves) return
    const done = (finished?: boolean) => {
      'worklet'
      if (finished) scheduleOnRN(ends.leave)
    }
    if (moves) position.value = withTiming(1, travel, done)
    else if (fades) opacity.value = withTiming(0, fade, done)
    else ends.leave()
  // What is pushed over it afterwards does not stop it.
  }, [leaves])

  // A window that stopped moving pages, or a page pushed over a swipe, leaves none of them part way.
  useEffect(() => {
    if (closing) {
      if (!moves && !fades) ends.leave()
      return
    }
    if (page.initial || (moves && onTop)) return
    if (position.value !== 0) {
      position.value = 0
      ends.arrive()
    }
  }, [moves, onTop])

  /** Where the finger started and where the page was then; a negative start is no swipe. */
  const startX = useSharedValue(-1)
  const base = useSharedValue(0)
  const span = useSharedValue(width)
  useEffect(() => { span.value = width }, [span, width])
  const swipe = useEvent<BackGestureEvent>(event => {
    'worklet'
    if (event.phase === 'start') {
      // The finger wins: whatever was moving stops where it is.
      cancelAnimation(position)
      opacity.value = 1
      base.value = position.value
      // From the left edge, a page at rest takes the finger's own place, so that its edge is under
      // the finger. Anywhere else it moves by what the finger does, and does not jump.
      startX.value = event.edge === 'left' && base.value === 0 ? 0 : event.x
    } else if (event.phase === 'progress') {
      if (startX.value < 0) return
      const travelled = event.edge === 'right' ? startX.value - event.x : event.x - startX.value
      position.value = Math.min(1, Math.max(0, base.value + travelled / span.value))
    } else if (event.phase === 'cancel') {
      startX.value = -1
      position.value = withTiming(0, back, arriveWhenDone)
    } else {
      startX.value = -1
      scheduleOnRN(ends.commit)
    }
  }, ['onBack'])

  const covered = closing || !onTop
  const parent = useContext(PageFocusContext)
  const [wasCovered, setWasCovered] = useState(false)
  // A page of a stack inside a page arrives when that page does.
  const arriving = !covered && parent !== 'covered' && (!arrived || parent === 'arriving')
  const reached = !covered && !arriving && parent !== 'covered'
  if (!reached && !wasCovered) setWasCovered(true)
  const focus: PageFocus = arriving ? 'arriving'
    : !reached ? 'covered'
    : page.initial && !wasCovered && parent !== 'top' ? 'start' : 'top'

  const pageStyle = useAnimatedStyle(() => {
    const cover = above && moves ? 1 - above.position.value : 0
    return {
      opacity: opacity.value,
      transform: [{ translateX: (position.value - UNDER_SHIFT * cover) * width }]
    }
  }, [above, moves, width])
  const dimStyle = useAnimatedStyle(() => {
    return { opacity: above && moves ? UNDER_DIM * (1 - above.position.value) : 0 }
  }, [above, moves])

  return (
    <Animated.View
      testID="page"
      collapsable={false}
      // A WebView, the transcript, does not take a parent's alpha: only a layer of the whole page
      // fades it with the rest.
      renderToHardwareTextureAndroid={fades && (closing || !arrived)}
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.canvas }, pageStyle]}
      // A page leaving lets the finger through to the one it uncovers.
      pointerEvents={covered ? 'none' : 'auto'}
      importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={covered}
    >
      <PageFocusContext.Provider value={focus}>{page.element}</PageFocusContext.Provider>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.shade }, dimStyle]}
      />
      <AnimatedBackGesture
        enabled={takesBack}
        // Reanimated takes the event on the UI thread, as its bare payload: the prop's type is React
        // Native's, for a listener in JavaScript.
        onBack={swipe as unknown as BackGestureViewProps['onBack']}
        style={styles.gesture}
      />
    </Animated.View>
  )
}

const AnimatedBackGesture = Animated.createAnimatedComponent(BackGestureView)

const styles = StyleSheet.create({
  stack: { flex: 1, overflow: 'hidden' },
  gesture: { position: 'absolute', width: 0, height: 0 }
})
