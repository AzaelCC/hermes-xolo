// Three layers. The palette holds raw values and is never read by a screen. Roles name what a colour
// is for and pick a palette value per scheme; screens and the DOM transcript read only roles.
// Scales (type, space, radius, elevation, motion, layout) are the same in both schemes.

const palette = {
  white: '#FFFFFF',
  // Stone: the cool neutrals of tile B (design 0003 §3).
  stone50: '#F5F5F2',
  stone100: '#EDEEEA',
  stone150: '#E9ECEA',
  stone175: '#ECEEEC',
  stone200: '#E2E3DF',
  stone250: '#E1E4DF',
  stone300: '#D5D7D2',
  stone450: '#7C8285',
  stone600: '#5E6366',
  stone700: '#3F4547',
  stone900: '#1B1D1E',
  // Obsidian: the dark neutrals.
  obsidian950: '#111415',
  obsidian925: '#161A1B',
  obsidian900: '#1A1E1F',
  obsidian875: '#191D1E',
  obsidian850: '#1F2526',
  obsidian825: '#232A2B',
  obsidian800: '#262B2C',
  obsidian750: '#343A3B',
  obsidian500: '#6B7476',
  obsidian300: '#99A2A3',
  obsidian200: '#C3C9CA',
  obsidian100: '#E8ECEC',
  // Xiuhitl: turquoise, the one accent.
  turquoise50: '#E1EEEC',
  turquoise700: '#2B7470',
  turquoise750: '#286E6A',
  turquoise800: '#215B58',
  turquoise300: '#7DC4BC',
  turquoise200: '#9AD3CC',
  turquoise900: '#1C2E2D',
  turquoise950: '#0B1A19',
  red50: '#F8EAE7',
  red700: '#A3392B',
  red300: '#F0A496',
  red950: '#2A1916',
  green50: '#E3F0E5',
  green700: '#2D6A3A',
  green300: '#8FD19E',
  green950: '#16261A',
  amber50: '#FBF1DC',
  amber700: '#7F5600',
  amber300: '#E8B75A',
  amber950: '#2A2110',
  black: '#000000',
  // Black at 40% and 60%: the dim behind a sheet or a dialog.
  scrim40: 'rgba(0, 0, 0, 0.4)',
  scrim60: 'rgba(0, 0, 0, 0.6)'
} as const

export type ColorScheme = 'light' | 'dark'

/** Colour roles. A component reads these names only, never the palette. */
export interface ColorRoles {
  /** The screen behind everything. */
  canvas: string
  /** A quieter area on the canvas: the desktop sidebar. */
  surfaceSubtle: string
  /** What floats or holds a control: the composer, cards, sheets, dialogs, menus. */
  surfaceRaised: string
  /** A pressed or hovered row or quiet button. */
  surfacePressed: string
  /** The selected row: the open session in the sidebar. Neutral: the accent stays rare. */
  surfaceSelected: string
  /** The user's messages. */
  surfaceBubble: string
  /** Code blocks and inline code. */
  surfaceCode: string
  /** The background of a tool-call chip. */
  surfaceTool: string
  textPrimary: string
  /** Body text one step quieter: tool chips, secondary buttons' icons. */
  textSecondary: string
  /** Meta text, placeholders and section labels; still AA on every surface it sits on. */
  textTertiary: string
  /** Links and accent-coloured text. */
  textAccent: string
  /** Text and icons on `accentFill`. */
  textOnAccent: string
  /** Hairlines between areas and around cards: decorative, no contrast requirement. */
  borderSubtle: string
  /** The outline of a quiet button (Deny, New session): decorative, its label identifies it. */
  borderQuiet: string
  /** The edge of a control only its edge identifies (a text field): 3:1 on its surface. */
  borderControl: string
  /** The one accent: the primary action, the send button, the fret, the connected dot. */
  accentFill: string
  accentFillPressed: string
  /** The keyboard focus ring: 3:1 against every surface it sits on. */
  focusRing: string
  dangerText: string
  dangerSurface: string
  warningText: string
  warningSurface: string
  /** Added lines in a diff (design 0005 §6.8). */
  diffAddedText: string
  diffAddedSurface: string
  /** Removed lines in a diff: the danger values. */
  diffRemovedText: string
  diffRemovedSurface: string
  /** The dim behind a sheet or dialog. Nothing is drawn on it, so it has no contrast rule. */
  scrim: string
  /** What a covered page dims to while a page slides over it (design 0003 §4.8), drawn at 35%. */
  shade: string
}

export const colorRoles: Record<ColorScheme, ColorRoles> = {
  light: {
    canvas: palette.stone50,
    surfaceSubtle: palette.stone100,
    surfaceRaised: palette.white,
    surfacePressed: palette.stone200,
    surfaceSelected: palette.stone250,
    surfaceBubble: palette.stone150,
    surfaceCode: palette.stone175,
    surfaceTool: palette.turquoise50,
    textPrimary: palette.stone900,
    textSecondary: palette.stone700,
    textTertiary: palette.stone600,
    textAccent: palette.turquoise750,
    textOnAccent: palette.white,
    borderSubtle: palette.stone200,
    borderQuiet: palette.stone300,
    borderControl: palette.stone450,
    accentFill: palette.turquoise700,
    accentFillPressed: palette.turquoise800,
    focusRing: palette.turquoise700,
    dangerText: palette.red700,
    dangerSurface: palette.red50,
    warningText: palette.amber700,
    warningSurface: palette.amber50,
    diffAddedText: palette.green700,
    diffAddedSurface: palette.green50,
    diffRemovedText: palette.red700,
    diffRemovedSurface: palette.red50,
    scrim: palette.scrim40,
    shade: palette.black
  },
  dark: {
    canvas: palette.obsidian950,
    surfaceSubtle: palette.obsidian925,
    surfaceRaised: palette.obsidian900,
    surfacePressed: palette.obsidian800,
    surfaceSelected: palette.obsidian825,
    surfaceBubble: palette.obsidian850,
    surfaceCode: palette.obsidian875,
    surfaceTool: palette.turquoise900,
    textPrimary: palette.obsidian100,
    textSecondary: palette.obsidian200,
    textTertiary: palette.obsidian300,
    textAccent: palette.turquoise300,
    textOnAccent: palette.turquoise950,
    borderSubtle: palette.obsidian800,
    borderQuiet: palette.obsidian750,
    borderControl: palette.obsidian500,
    accentFill: palette.turquoise300,
    accentFillPressed: palette.turquoise200,
    focusRing: palette.turquoise300,
    dangerText: palette.red300,
    dangerSurface: palette.red950,
    warningText: palette.amber300,
    warningSurface: palette.amber950,
    diffAddedText: palette.green300,
    diffAddedSurface: palette.green950,
    diffRemovedText: palette.red300,
    diffRemovedSurface: palette.red950,
    scrim: palette.scrim60,
    shade: palette.black
  }
}

/** Default sizes and line heights in dp. React Native scales both with the system text size. */
export const typeScale = {
  largeTitle: { fontSize: 28, lineHeight: 34, fontWeight: '600' },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  bodyStrong: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  message: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  label: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  small: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  code: { fontSize: 13, lineHeight: 20, fontWeight: '400' }
} as const

export type TypeStyle = keyof typeof typeScale

/** System fonts only: SF on Apple platforms, Roboto on Android, Segoe UI on Windows. */
export const fontFamilies = {
  /** React Native: undefined means the platform's system font. */
  native: { mono: { ios: 'Menlo', default: 'monospace' } },
  css: {
    text: 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, "Noto Sans", sans-serif',
    mono: 'ui-monospace, "SF Mono", "Cascadia Code", "Segoe UI Mono", Menlo, Consolas, "Liberation Mono", monospace'
  }
} as const

/** A 4 dp grid. */
export const space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
  transcriptGutter: 20,
  transcriptBlockGap: 12,
  desktopTranscriptBlockGap: 14,
  toolChipGap: 6
} as const

/** Round, as tile B: chips 14, cards 18, bubbles 20, the composer 24, buttons are pills. */
export const radius = { sm: 6, md: 10, chip: 14, card: 18, bubble: 20, composer: 24, full: 999 } as const

/** Flat by default: only what floats over content casts a shadow. */
export const elevation = {
  flat: 'none',
  overlay: '0 4px 12px rgba(0, 0, 0, 0.10), 0 16px 40px rgba(0, 0, 0, 0.14)'
} as const

/**
 * Durations in ms (design 0003 §4.8). Under reduce motion only `fast`, for a fade in place, keeps
 * its time; every other duration is 0 (design 0003 §7.5).
 */
export const motion = {
  fast: 100,
  quick: 150,
  base: 200,
  travel: 250,
  slow: 300,
  easing: 'cubic-bezier(0.2, 0, 0, 1)'
} as const

export type MotionToken = Exclude<keyof typeof motion, 'easing'>

export const layout = {
  /** The transcript and composer column. */
  readingWidth: 720,
  /** Forms such as add-host. */
  formWidth: 560,
  approvalWidth: 520,
  sidebarWidth: 264,
  /** At and above this window width the session list stays beside the session (PRD R58). */
  wideBreakpoint: 768,
  /** Minimum hit target per platform. */
  hitTarget: { ios: 44, android: 48, desktop: 32 }
} as const
