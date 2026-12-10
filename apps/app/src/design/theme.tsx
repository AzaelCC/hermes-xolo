// Spike #3 prototype: the theme a screen reads. One provider at the root resolves the system's
// colour scheme, text size and reduce-motion setting into concrete values; components read them with
// `useTheme()` and build styles with `useStyles()`, memoised per theme.
import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import {
  AccessibilityInfo, Platform, useColorScheme, useWindowDimensions, type TextStyle
} from 'react-native'
import { cssVariables } from './css-variables'
import { applyDocumentTheme } from './document-theme'
import {
  colorRoles, elevation, fontFamilies, layout, motion, radius, space, typeScale,
  type ColorRoles, type ColorScheme, type TypeStyle
} from './tokens'

export interface Theme {
  scheme: ColorScheme
  colors: ColorRoles
  /** Text styles at the default size; React Native scales them with the system text size. */
  type: Record<TypeStyle, TextStyle>
  /** The system text size as a multiplier (1 = default). The DOM transcript sizes its root with it. */
  fontScale: number
  space: typeof space
  radius: typeof radius
  elevation: typeof elevation
  motion: { fast: number; base: number; slow: number; easing: string }
  layout: typeof layout
  /** Desktop: Electron's renderer. A platform touch for hit targets and hover, not a look. */
  desktop: boolean
  hitTarget: number
  reduceMotion: boolean
}

export function buildTheme(scheme: ColorScheme, fontScale: number, reduceMotion: boolean): Theme {
  const desktop = Platform.OS === 'web'
  const mono = Platform.select(fontFamilies.native.mono)
  const type = Object.fromEntries(Object.entries(typeScale).map(([name, style]) => [name, {
    fontSize: style.fontSize,
    // React Native scales fontSize and lineHeight with the system text size by itself (iOS
    // RCTAttributedTextUtils, Android TextAttributes). Multiplying here would scale twice.
    lineHeight: style.lineHeight,
    fontWeight: style.fontWeight,
    ...(name === 'code' ? { fontFamily: desktop ? fontFamilies.css.mono : mono } : {}),
    ...(desktop && name !== 'code' ? { fontFamily: fontFamilies.css.text } : {})
  } satisfies TextStyle])) as Record<TypeStyle, TextStyle>
  return {
    scheme,
    colors: colorRoles[scheme],
    type,
    fontScale,
    space,
    radius,
    elevation,
    motion: reduceMotion ? { fast: 0, base: 0, slow: 0, easing: motion.easing } : motion,
    layout,
    desktop,
    hitTarget: desktop ? layout.hitTarget.desktop : Platform.OS === 'android' ? layout.hitTarget.android : layout.hitTarget.ios,
    reduceMotion
  }
}

const ThemeContext = createContext<Theme | null>(null)

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false)
  useEffect(() => {
    let live = true
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (live) setReduce(value) })
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce)
    return () => {
      live = false
      subscription.remove()
    }
  }, [])
  return reduce
}

export function ThemeProvider({ children, scheme: forced }: PropsWithChildren<{ scheme?: ColorScheme }>) {
  const system = useColorScheme()
  const { fontScale } = useWindowDimensions()
  const reduceMotion = useReduceMotion()
  const scheme: ColorScheme = forced ?? (system === 'dark' ? 'dark' : 'light')
  const theme = useMemo(() => buildTheme(scheme, fontScale, reduceMotion), [scheme, fontScale, reduceMotion])
  useEffect(() => applyDocumentTheme(cssVariables(theme), theme.scheme), [theme])
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext)
  if (!theme) throw new Error('useTheme() needs a ThemeProvider above it.')
  return theme
}

/** `const styles = useStyles(makeStyles)` with `makeStyles = (t: Theme) => StyleSheet.create({...})`. */
export function useStyles<T>(factory: (theme: Theme) => T): T {
  const theme = useTheme()
  return useMemo(() => factory(theme), [factory, theme])
}
