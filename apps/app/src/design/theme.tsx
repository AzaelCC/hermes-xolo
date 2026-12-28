import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type PropsWithChildren } from 'react'
import {
  AccessibilityInfo, Platform, useColorScheme, type TextStyle
} from 'react-native'
import { applyDocumentTheme } from './document-theme'
import { useFontScale } from './font-scale'
import {
  colorRoles, elevation, fontFamilies, layout, motion, radius, space, typeScale,
  type ColorRoles, type ColorScheme, type TypeStyle
} from './tokens'

export interface Theme {
  scheme: ColorScheme
  colors: ColorRoles
  /** Default-size styles. React Native scales the font size and line height. */
  type: Record<TypeStyle, TextStyle>
  fontScale: number
  space: typeof space
  radius: typeof radius
  elevation: typeof elevation
  layout: typeof layout
  /**
   * Durations in ms and the easing (design 0003 §4.8). Components ask here, never by branching on
   * `reduceMotion`: `fast` is for a fade in place and is the one duration kept under reduce
   * motion; every other duration is 0 then (design 0003 §7.5).
   */
  motion: {
    fast: number
    quick: number
    base: number
    travel: number
    slow: number
    easing: string
  }
  desktop: boolean
  hitTarget: number
  reduceMotion: boolean
}

export function buildTheme(scheme: ColorScheme, fontScale: number, reduceMotion: boolean): Theme {
  const desktop = Platform.OS === 'web'
  const mono = desktop ? fontFamilies.css.mono : Platform.select(fontFamilies.native.mono)
  const text = desktop ? fontFamilies.css.text : undefined
  const type = Object.fromEntries(Object.entries(typeScale).map(([name, style]) => [
    name, { ...style, fontFamily: name === 'code' ? mono : text }
  ])) as Theme['type']
  return {
    scheme,
    colors: colorRoles[scheme],
    type,
    fontScale: desktop ? 1 : fontScale,
    space,
    radius,
    elevation,
    motion: reduceMotion ? { ...motion, quick: 0, base: 0, travel: 0, slow: 0 } : motion,
    layout,
    desktop,
    hitTarget: desktop ? layout.hitTarget.desktop : Platform.OS === 'android' ? layout.hitTarget.android : layout.hitTarget.ios,
    reduceMotion
  }
}

const ThemeContext = createContext<Theme | null>(null)

function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false)
  useEffect(() => {
    let initialReadPending = true
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      initialReadPending = false
      setReduceMotion(enabled)
    })
    void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (initialReadPending) setReduceMotion(enabled)
    })
    return () => {
      initialReadPending = false
      subscription?.remove()
    }
  }, [])
  return reduceMotion
}

export function ThemeProvider({ children }: PropsWithChildren) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light'
  const fontScale = useFontScale()
  const reduceMotion = useReduceMotion()
  const theme = useMemo(() => buildTheme(scheme, fontScale, reduceMotion), [scheme, fontScale, reduceMotion])
  useLayoutEffect(() => applyDocumentTheme(theme), [theme])
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext)
  if (!theme) throw new Error('useTheme() needs a ThemeProvider above it.')
  return theme
}

export function useStyles<T>(factory: (theme: Theme) => T): T {
  const theme = useTheme()
  return useMemo(() => factory(theme), [factory, theme])
}
