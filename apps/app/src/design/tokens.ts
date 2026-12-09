// Spike #3 prototype: Xolo's design tokens. Throwaway code; the design is docs/design/0003.
//
// Three layers. The palette holds raw values and is never read by a screen. Roles name what a colour
// is for and pick a palette value per scheme; screens and the DOM transcript read only roles.
// Scales (type, space, radius, elevation, motion, layout) are the same in both schemes.

export const palette = {
  white: '#FFFFFF',
  black: '#000000',
  neutral50: '#F7F7F8',
  neutral100: '#EFEFF1',
  neutral200: '#E3E3E7',
  neutral300: '#CDCDD3',
  neutral400: '#8A8A94',
  neutral500: '#6B6B75',
  neutral600: '#55555E',
  neutral700: '#3E3E45',
  neutral800: '#2A2A30',
  neutral850: '#202024',
  neutral900: '#18181B',
  neutral950: '#111113',
  jade50: '#E9F5F1',
  jade100: '#CFEBE2',
  jade300: '#73C5AD',
  jade400: '#4BB094',
  jade500: '#239076',
  jade600: '#18735E',
  jade700: '#125C4B',
  jade900: '#0A2620',
  jade950: '#06201A',
  red50: '#FEF3F2',
  red300: '#FDA29B',
  red600: '#C2281C',
  red950: '#2B1210',
  amber50: '#FFF7E6',
  amber300: '#F5C451',
  amber700: '#8A5800',
  amber950: '#2A200C'
} as const

export type ColorScheme = 'light' | 'dark'

/** Colour roles. A component reads these names only, never the palette. */
export interface ColorRoles {
  /** The screen behind everything. */
  canvas: string
  /** A quieter area on the canvas: the sidebar, the user's messages, code blocks. */
  surfaceSubtle: string
  /** What floats: sheets, dialogs, menus, the composer. */
  surfaceRaised: string
  /** A pressed or hovered row or quiet button. */
  surfacePressed: string
  /** The selected row: the open session in the sidebar. */
  surfaceSelected: string
  textPrimary: string
  textSecondary: string
  /** Placeholders and the least important meta text; still AA on every surface. */
  textTertiary: string
  /** Links and accent-coloured text. */
  textAccent: string
  /** Text on `accentFill`. */
  textOnAccent: string
  /** Hairlines between rows and around cards: decorative, no contrast requirement. */
  borderSubtle: string
  /** The edge of a control the user must find (text field, switch track): 3:1 on its surface. */
  borderControl: string
  /** The one accent: the primary button, the send button, the selected indicator. */
  accentFill: string
  accentFillPressed: string
  /** The keyboard focus ring: 3:1 against every surface it sits on. */
  focusRing: string
  dangerText: string
  dangerSurface: string
  warningText: string
  warningSurface: string
}

export const colorRoles: Record<ColorScheme, ColorRoles> = {
  light: {
    canvas: palette.white,
    surfaceSubtle: palette.neutral50,
    surfaceRaised: palette.white,
    surfacePressed: palette.neutral100,
    surfaceSelected: palette.jade50,
    textPrimary: palette.neutral900,
    textSecondary: palette.neutral600,
    textTertiary: palette.neutral500,
    textAccent: palette.jade600,
    textOnAccent: palette.white,
    borderSubtle: palette.neutral200,
    borderControl: palette.neutral400,
    accentFill: palette.jade600,
    accentFillPressed: palette.jade700,
    focusRing: palette.jade500,
    dangerText: palette.red600,
    dangerSurface: palette.red50,
    warningText: palette.amber700,
    warningSurface: palette.amber50
  },
  dark: {
    canvas: palette.neutral950,
    surfaceSubtle: palette.neutral900,
    surfaceRaised: palette.neutral850,
    surfacePressed: palette.neutral800,
    surfaceSelected: palette.jade950,
    textPrimary: '#EDEDEF',
    textSecondary: '#ABABB4',
    textTertiary: '#8E8E98',
    textAccent: palette.jade300,
    textOnAccent: palette.jade900,
    borderSubtle: palette.neutral800,
    borderControl: palette.neutral500,
    accentFill: palette.jade400,
    accentFillPressed: palette.jade300,
    focusRing: palette.jade300,
    dangerText: palette.red300,
    dangerSurface: palette.red950,
    warningText: palette.amber300,
    warningSurface: palette.amber950
  }
}

/**
 * The type scale, in dp at the default text size. Line heights are given at that size too: React
 * Native scales `fontSize` with the system setting but not `lineHeight`, so the theme multiplies
 * both (theme.tsx). Weights are the three every system font has.
 */
export const typeScale = {
  largeTitle: { fontSize: 28, lineHeight: 34, fontWeight: '600' },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  bodyStrong: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  label: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  small: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  code: { fontSize: 14, lineHeight: 21, fontWeight: '400' }
} as const

export type TypeStyle = keyof typeof typeScale

/** System fonts only: SF on Apple platforms, Roboto on Android, Segoe UI on Windows. */
export const fontFamilies = {
  /** React Native: undefined means the platform's system font. */
  native: { text: undefined, mono: { ios: 'Menlo', android: 'monospace', default: 'monospace' } },
  css: {
    text: 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, "Noto Sans", sans-serif',
    mono: 'ui-monospace, "SF Mono", "Cascadia Code", "Segoe UI Mono", Menlo, Consolas, "Liberation Mono", monospace'
  }
} as const

/** A 4 dp grid. */
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const

export const radius = { sm: 6, md: 10, lg: 14, xl: 20, full: 999 } as const

/** Flat by default: only what floats over content casts a shadow. */
export const elevation = {
  flat: 'none',
  raised: '0 1px 2px rgba(0, 0, 0, 0.06), 0 2px 8px rgba(0, 0, 0, 0.06)',
  overlay: '0 4px 12px rgba(0, 0, 0, 0.10), 0 16px 40px rgba(0, 0, 0, 0.14)'
} as const

/** Durations in ms; zero for everything but fades when the system asks to reduce motion. */
export const motion = { fast: 100, base: 200, slow: 300, easing: 'cubic-bezier(0.2, 0, 0, 1)' } as const

export const layout = {
  /** The transcript and composer column. */
  readingWidth: 720,
  /** Forms such as add-host. */
  formWidth: 560,
  sidebarWidth: 300,
  /** At and above this window width the session list stays beside the session (PRD R58). */
  wideBreakpoint: 768,
  /** Minimum hit target per platform. */
  hitTarget: { ios: 44, android: 48, desktop: 32 }
} as const
