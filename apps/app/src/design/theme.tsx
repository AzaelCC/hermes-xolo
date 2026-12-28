import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type PropsWithChildren } from 'react'
import {
  AccessibilityInfo, Platform, useColorScheme, type TextStyle
} from 'react-native'
import { applyDocumentTheme } from './document-theme'
import { useFontScale } from './font-scale'
import {
  colorRoles, elevation, fontFamilies, layout, motion, radius, space, typeScale,
  type ColorRoles, type ColorScheme, type MotionToken, type TypeStyle
} from './tokens'

export interface ThemeMotion {
  /** Raw token values, for the CSS variables and tests only. Components call `duration()`. */
  fast: number
  /** Raw token value, for the CSS variables and tests only. Components call `duration()`. */
  quick: number
  /** Raw token value, for the CSS variables and tests only. Components call `duration()`. */
  base: number
  /** Raw token value, for the CSS variables and tests only. Components call `duration()`. */
  travel: number
  /** Raw token value, for the CSS variables and tests only. Components call `duration()`. */
  slow: number
  easing: string
  /**
   * The one way a component asks for a duration (design 0003 §7.5), never by branching on
   * `reduceMotion` or reading the raw tokens. Under normal motion it is the token's duration.
   * Under reduce motion a fade in place (`'fade'`) keeps at most `fast`, and anything that slides
   * or scales (`'move'`) is 0.
   */
  duration(token: MotionToken, kind: 'fade' | 'move'): number
}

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
  /** Durations in ms and the easing (design 0003 §4.8), zeroed by reduce motion as §7.5 says. */
  motion: ThemeMotion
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
    motion: {
      ...(reduceMotion ? { ...motion, quick: 0, base: 0, travel: 0, slow: 0 } : motion),
      duration: (token, kind) => {
        if (!reduceMotion) return motion[token]
        return kind === 'fade' ? Math.min(motion[token], motion.fast) : 0
      }
    },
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
