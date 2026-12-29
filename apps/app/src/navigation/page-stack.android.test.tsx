// The stack's own behaviour, under expo-router itself: what is drawn, where each page stands, who
// takes the system's back, and what a screen reader can reach. Reanimated is replaced by plain
// values and animations that wait to be finished by hand.
import { act, render, screen } from '@testing-library/react-native'
import { router, usePathname } from 'expo-router'
import { ExpoRoot } from 'expo-router/build/ExpoRoot.js'
import { useEffect, useState } from 'react'
import { AccessibilityInfo, Dimensions, Text } from 'react-native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Button } from '../design/Button'
import { Dialog } from '../design/Dialog'
import { Screen } from '../design/Screen'
import { ThemeProvider } from '../design/theme'
import { PageStack } from './page-stack.android'

interface Animation {
  to: number
  duration: number
  value: { value: number }
  done?: (finished: boolean) => void
}

const motion = vi.hoisted(() => {
  // expo-router reaches for Expo's native globals and modules as it loads.
  class Native { addListener() { return { remove() {} } } }
  const modules: Record<string, object> = {
    ExpoLinking: { getLinkingURL: () => null, addListener: () => ({ remove() {} }) },
    ExponentConstants: { manifest: JSON.stringify({ scheme: 'xolo' }) }
  }
  Object.assign(globalThis, {
    __DEV__: false,
    expo: {
      EventEmitter: Native, NativeModule: Native, SharedObject: Native, SharedRef: Native,
      modules: new Proxy(modules, { get: (known, name: string) => known[name] ?? new Native() })
    }
  })
  return { values: [] as { value: number }[], running: [] as Animation[] }
})

vi.mock('react-native-reanimated', async () => {
  const actual = await vi.importActual<typeof import('react-native-reanimated')>('react-native-reanimated')
  const { useState: useActualState } = await vi.importActual<typeof import('react')>('react')
  const make = (value: number) => {
    let current: number | Omit<Animation, 'value'> = value
    const shared = {
      get value() { return current as number },
      set value(next: number) {
        // Assigning anything ends what was moving the value, as Reanimated does.
        const running = motion.running.find(animation => animation.value === shared)
        if (running) {
          motion.running.splice(motion.running.indexOf(running), 1)
          running.done?.(false)
        }
        if (typeof next === 'object') motion.running.push({ ...(next as Omit<Animation, 'value'>), value: shared })
        else current = next
      }
    }
    return shared
  }
  return {
    ...actual,
    default: actual.default,
    makeMutable: (value: number) => {
      const shared = make(value)
      motion.values.push(shared)
      return shared
    },
    useSharedValue: (value: number) => useActualState(() => make(value))[0],
    useAnimatedStyle: (style: () => object) => style(),
    useEvent: (handler: (event: unknown) => void) => (event: { nativeEvent: unknown }) => handler(event.nativeEvent),
    cancelAnimation: (shared: { value: number }) => {
      const where = shared.value
      shared.value = where
    },
    withTiming: (to: number, config: { duration: number }, done?: (finished: boolean) => void) =>
      ({ to, duration: config.duration, done })
  }
})
vi.mock('react-native-worklets', async () => ({
  ...await vi.importActual<object>('react-native-worklets'),
  scheduleOnRN: (run: (...args: unknown[]) => void, ...args: unknown[]) => run(...args)
}))
vi.mock('../../modules/back-gesture', async () => {
  const { forwardRef } = await vi.importActual<typeof import('react')>('react')
  const { View } = await vi.importActual<typeof import('react-native')>('react-native')
  return { BackGestureView: forwardRef((props: object, ref) => <View testID="gesture" ref={ref as never} {...props} />) }
})

const mounts: string[] = []
function Page({ name, children }: { name: string; children?: React.ReactNode }) {
  const path = usePathname()
  useEffect(() => {
    mounts.push(`+${name}`)
    return () => { mounts.push(`-${name}`) }
  }, [name])
  return <Screen title={name}><Text>{`${name} body`}</Text><Text>{`${name} at ${path}`}</Text>{children}</Screen>
}

function WithDialog() {
  const [open, setOpen] = useState(true)
  return (
    <Page name="Ask">
      <Dialog visible={open} title="Sure?" text="It cannot be undone." onDismiss={() => setOpen(false)}
        actions={[<Button key="no" title="No" onPress={() => setOpen(false)} />]} />
    </Page>
  )
}

function Rows() {
  return <Screen title="Rows" list={{ items: ['a'], keyOf: item => item, render: item => <Text>{item}</Text> }} />
}

// The app's shape: a stack of pages, one of which holds a stack of its own.
const routes: Record<string, object> = {
  './_layout.js': { default: () => <ThemeProvider><PageStack /></ThemeProvider> },
  './index.js': { default: () => <Page name="Hosts" /> },
  './form.js': { default: () => <Page name="Form" /> },
  './ask.js': { default: WithDialog },
  './sessions/_layout.js': { default: () => <PageStack /> },
  './sessions/index.js': { default: () => <Page name="List" /> },
  './sessions/rows.js': { default: Rows },
  './sessions/[id].js': { default: () => <Page name="Session" /> }
}
const context = Object.assign((key: string) => routes[key], {
  keys: () => Object.keys(routes), resolve: (key: string) => key, id: 'pages'
})

const phone = { width: 400, height: 800, scale: 1, fontScale: 1 }
const resize = (width: number) => act(async () => {
  Dimensions.set({ window: { ...phone, width }, screen: { ...phone, width } })
})

let reduce = false
let focusEvents: string[] = []

vi.setConfig({ testTimeout: 30_000 })
beforeEach(async () => {
  motion.values.length = 0
  motion.running.length = 0
  mounts.length = 0
  reduce = false
  focusEvents = []
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(reduce))
  vi.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation((target, type) => {
    focusEvents.push(`${type}:${String((target as unknown as { props: { children: unknown } }).props.children)}`)
  })
  await resize(phone.width)
})
afterEach(() => { vi.restoreAllMocks() })

const open = () => render(<ExpoRoot context={context as never} location="/" />)
const push = (path: string) => act(async () => { router.push(path as never) })
const back = () => act(async () => { router.back() })
const finish = () => act(async () => {
  while (motion.running.length) {
    const animation = motion.running.shift()!
    animation.value.value = animation.to
    animation.done?.(true)
  }
})
const go = async (...paths: string[]) => {
  for (const path of paths) {
    await push(path)
    await finish()
  }
}
const hidden = { includeHiddenElements: true }
const pages = () => screen.queryAllByTestId('page', hidden)
const gestures = () => screen.queryAllByTestId('gesture', hidden)
const taking = () => gestures().filter(view => view.props.enabled === true)
const swipe = (phase: string, x = 0, edge = 'left') => act(async () => {
  taking()[0]!.props.onBack({ nativeEvent: { phase, x, edge } })
})
/** The page made `index`th since the test began: its position, then its opacity. */
const position = (index: number) => motion.values[index * 2]!
const opacity = (index: number) => motion.values[index * 2 + 1]!
const reachable = () => screen.queryAllByRole('header').map(header => header.props.children as string)

it('slides a pushed page in over the one under it, for the travel time', async () => {
  await open()
  expect(motion.running).toEqual([])
  expect(taking()).toHaveLength(0)

  await push('/form')

  expect(position(1).value).toBe(1)
  expect(motion.running).toMatchObject([{ to: 0, duration: 250, value: position(1) }])
  await finish()
  expect(position(1).value).toBe(0)
  expect(taking()).toHaveLength(1)
})

it('lets a screen reader reach only the page on top, and moves its focus there once it arrives', async () => {
  await open()
  expect(focusEvents).toEqual([])
  expect(reachable()).toEqual(['Hosts'])

  await push('/form')
  expect(reachable()).toEqual(['Form'])
  expect(focusEvents).toEqual([])
  await finish()
  expect(reachable()).toEqual(['Form'])
  expect(focusEvents).toEqual(['focus:Form'])

  await back()
  expect(reachable()).toEqual(['Hosts'])
  expect(focusEvents).toEqual(['focus:Form', 'focus:Hosts'])
})

it('moves focus into a stack inside a page, and only one page takes the back', async () => {
  await open()
  await go('/sessions')
  expect(focusEvents).toEqual(['focus:List'])
  expect(taking()).toHaveLength(1)

  await go('/sessions/one')
  expect(focusEvents).toEqual(['focus:List', 'focus:Session'])
  expect(reachable()).toEqual(['Session'])
  expect(taking()).toHaveLength(1)
  await swipe('commit')
  await finish()

  // The inner stack went back, not the one around it.
  expect(reachable()).toEqual(['List'])
  expect(mounts).not.toContain('-List')
  expect(mounts).toContain('-Session')
})

it('holds back a list’s rows out of sight until its page has arrived', async () => {
  await open()
  // Undefined is the list's own, much larger, window.
  const windowSize = () => {
    let list = screen.getByText('a', hidden).parent
    while (list && list.props.keyExtractor === undefined) list = list.parent
    return list!.props.windowSize as number | undefined
  }

  // The list is in a stack inside the page that is sliding, where it is the first page.
  await push('/sessions/rows')
  expect(windowSize()).toBe(1)
  await finish()
  expect(windowSize()).toBeUndefined()

  // Covered, it keeps the rows it has.
  await go('/form')
  expect(windowSize()).toBeUndefined()
})

it('keeps a popped page as it was until it has left', async () => {
  await open()
  await go('/form')

  await back()

  expect(pages()).toHaveLength(2)
  expect(pages()[1]!.props.pointerEvents).toBe('none')
  expect(screen.getByText('Form body', hidden)).toBeTruthy()
  expect(motion.running).toMatchObject([{ to: 1, duration: 250, value: position(1) }])
  expect(mounts).not.toContain('-Form')
  await finish()
  expect(pages()).toHaveLength(1)
  expect(mounts).toContain('-Form')
})

it('keeps what a popped page with a stack of its own was showing', async () => {
  await open()
  await go('/sessions', '/sessions/one')
  mounts.length = 0

  await act(async () => { router.dismissTo('/') })

  expect(screen.getByText('Session body', hidden)).toBeTruthy()
  expect(mounts).toEqual([])
  await finish()
  expect(mounts.sort()).toEqual(['-List', '-Session'])
  expect(pages()).toHaveLength(1)
})

it('lets both pages leave when back comes twice in one stack', async () => {
  await open()
  await go('/form', '/sessions')

  await back()
  await back()

  expect(motion.running).toMatchObject([{ to: 1, value: position(2) }, { to: 1, value: position(1) }])
  await finish()
  expect(reachable()).toEqual(['Hosts'])
  expect(pages()).toHaveLength(1)
})

it('lets every page over the one returned to leave at once', async () => {
  await open()
  await go('/form', '/sessions')

  await act(async () => { router.dismissTo('/') })

  expect(motion.running).toHaveLength(2)
  await finish()
  expect(pages()).toHaveLength(1)
})

it('lets a page left under a replacement leave when that one is popped on its way in', async () => {
  await open()
  await go('/form')
  await act(async () => { router.replace('/sessions') })

  await back()
  await finish()

  expect(reachable()).toEqual(['Hosts'])
  expect(pages()).toHaveLength(1)
})

it('turns a page round from where it is when back comes during its way in', async () => {
  await open()
  await push('/form')
  const way = motion.running[0]!
  way.value.value = 0.4

  await back()

  expect(motion.running).toMatchObject([{ to: 1, value: position(1) }])
  expect(position(1).value).toBe(0.4)
  await finish()
  expect(pages()).toHaveLength(1)
})

it('puts a page pushed during a pop over the one still leaving, and drops that one', async () => {
  await open()
  await go('/form')
  await back()

  await push('/sessions')

  expect(pages().length).toBeGreaterThanOrEqual(3)
  await finish()
  expect(reachable()).toEqual(['List'])
  expect(screen.queryByText('Form body', hidden)).toBeNull()
})

it('keeps a replaced page still under the one that takes its place', async () => {
  await open()
  await go('/form')

  await act(async () => { router.replace('/sessions') })

  expect(motion.running).toMatchObject([{ to: 0, value: position(2) }])
  expect(position(1).value).toBe(0)
  expect(screen.getByText('Form body', hidden)).toBeTruthy()
  await finish()
  expect(screen.queryByText('Form body', hidden)).toBeNull()
})

it('moves the page with the finger, from either edge, and goes on when the system commits', async () => {
  await open()
  await go('/form')

  await swipe('start', 10)
  await swipe('progress', 100)
  // The page's edge is where the finger is, not 10 dp short of it.
  expect(position(1).value).toBe(0.25)
  await swipe('commit')

  expect(motion.running).toMatchObject([{ to: 1, value: position(1) }])
  expect(position(1).value).toBe(0.25)
  await finish()
  expect(reachable()).toEqual(['Hosts'])

  await go('/form')
  await swipe('start', 390, 'right')
  await swipe('progress', 190, 'right')
  expect(position(2).value).toBe(0.5)
})

it('returns the page in the quick time when the swipe is cancelled', async () => {
  await open()
  await go('/form')
  await swipe('start', 0)
  await swipe('progress', 200)

  await swipe('cancel')

  expect(motion.running).toMatchObject([{ to: 0, duration: 150, value: position(1) }])
  await finish()
  expect(position(1).value).toBe(0)
  expect(reachable()).toEqual(['Form'])
  expect(taking()).toHaveLength(1)
})

it('lets the finger take over a page that is still coming in', async () => {
  await open()
  await push('/form')
  motion.running[0]!.value.value = 0.6

  await swipe('start', 0)
  expect(motion.running).toEqual([])
  await swipe('progress', 40)
  expect(position(1).value).toBeCloseTo(0.7)
  await swipe('cancel')
  await finish()
  expect(position(1).value).toBe(0)
  expect(focusEvents).toEqual(['focus:Form'])
})

it('does not pop a page pushed while another was being swiped away', async () => {
  await open()
  await go('/form')
  await swipe('start', 0)
  await swipe('progress', 200)
  const swiped = taking()[0]!.props.onBack as (event: object) => void

  await push('/sessions')
  await act(async () => { swiped({ nativeEvent: { phase: 'commit', x: 0, edge: 'left' } }) })
  await finish()

  expect(reachable()).toEqual(['List'])
  expect(screen.getByText('Form body', hidden)).toBeTruthy()
  expect(position(1).value).toBe(0)
})

it('keeps every page and stops all motion when the window turns wide, and takes it up again', async () => {
  await open()
  await go('/sessions')
  await push('/sessions/one')
  mounts.length = 0

  await resize(900)

  expect(motion.running).toEqual([])
  // React Native's own back answers on a wide window, where no page follows the finger.
  expect(taking()).toHaveLength(0)
  expect(reachable()).toEqual(['Session'])
  await resize(phone.width)
  expect(mounts).toEqual([])
  expect(taking()).toHaveLength(1)
  await resize(900)
  await back()
  expect(motion.running).toEqual([])
  expect(reachable()).toEqual(['List'])
  await push('/sessions/two')
  expect(motion.running).toEqual([])
})

it('drops a page that is still leaving when the window turns wide', async () => {
  await open()
  await go('/form')
  await back()

  await resize(900)

  expect(pages()).toHaveLength(1)
})

it('only fades, and leaves back to the system, under reduce motion', async () => {
  reduce = true
  await open()
  await act(async () => {})

  await push('/form')

  expect(position(1).value).toBe(0)
  expect(opacity(1).value).toBe(0)
  expect(motion.running).toMatchObject([{ to: 1, duration: 100, value: opacity(1) }])
  // A WebView fades only as part of a layer of its whole page, held no longer than the fade.
  const layered = () => pages().map(view => view.props.renderToHardwareTextureAndroid as boolean)
  expect(layered()).toEqual([false, true])
  await finish()
  expect(layered()).toEqual([false, false])
  expect(taking()).toHaveLength(0)
  await back()
  expect(layered()).toEqual([false, true])
  expect(motion.running).toMatchObject([{ to: 0, duration: 100, value: opacity(1) }])
  await finish()
  expect(pages()).toHaveLength(1)
})

it('leaves back to an open dialog, which is a window of its own over the stack', async () => {
  await open()
  await go('/ask')
  const dialog = screen.getByText('It cannot be undone.')
  let modal = dialog.parent
  while (modal && !modal.props.onRequestClose) modal = modal.parent

  // Android gives back to the top window: the dialog's, not the activity the stack listens to.
  await act(async () => { (modal!.props.onRequestClose as () => void)() })

  expect(screen.queryByText('It cannot be undone.')).toBeNull()
  expect(reachable()).toEqual(['Ask'])
  expect(motion.running).toEqual([])
})
