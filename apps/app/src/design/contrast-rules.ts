import type { ColorRoles } from './tokens'

export type Role = keyof ColorRoles

const chrome = ['canvas', 'surfaceSubtle', 'surfaceRaised', 'surfacePressed', 'surfaceSelected'] as const
const content = ['surfaceBubble', 'surfaceCode', 'surfaceTool'] as const
const banners = ['dangerSurface', 'warningSurface'] as const
const diffs = ['diffAddedSurface', 'diffRemovedSurface'] as const
const control = ['canvas', 'surfaceSubtle', 'surfaceRaised'] as const

export interface ContrastRule {
  foreground: Role
  backgrounds: readonly Role[]
  minimum: number
}

/**
 * The role pairs and minimum ratios of design 0003 §4.3. `tokens.test.ts` checks every pair, and a
 * component test checks that the pairs a component draws are in this table.
 */
export const contrastRules: readonly ContrastRule[] = [
  { foreground: 'textPrimary', backgrounds: [...chrome, ...content, ...banners, ...diffs], minimum: 4.5 },
  { foreground: 'textSecondary', backgrounds: [...chrome, 'surfaceTool', 'surfaceCode'], minimum: 4.5 },
  { foreground: 'textTertiary', backgrounds: [...chrome, ...content], minimum: 4.5 },
  { foreground: 'textAccent', backgrounds: [...chrome, 'surfaceCode', ...banners], minimum: 4.5 },
  { foreground: 'textAccent', backgrounds: ['surfaceTool'], minimum: 3 },
  { foreground: 'textOnAccent', backgrounds: ['accentFill', 'accentFillPressed'], minimum: 4.5 },
  { foreground: 'dangerText', backgrounds: ['canvas', 'dangerSurface', 'surfaceRaised'], minimum: 4.5 },
  { foreground: 'warningText', backgrounds: ['canvas', 'warningSurface', 'surfaceRaised'], minimum: 4.5 },
  { foreground: 'dangerText', backgrounds: ['surfaceTool'], minimum: 3 },
  { foreground: 'diffAddedText', backgrounds: ['diffAddedSurface', 'surfaceCode'], minimum: 4.5 },
  { foreground: 'diffRemovedText', backgrounds: ['diffRemovedSurface', 'surfaceCode'], minimum: 4.5 },
  { foreground: 'borderControl', backgrounds: control, minimum: 3 },
  { foreground: 'accentFill', backgrounds: control, minimum: 3 },
  { foreground: 'focusRing', backgrounds: [...chrome, ...content, ...banners, 'diffAddedSurface'], minimum: 3 }
]
