import { describe, expect, it } from 'vitest'
import { contrast } from './contrast'
import { colorRoles, type ColorRoles } from './tokens'

type Role = keyof ColorRoles

const chrome = ['canvas', 'surfaceSubtle', 'surfaceRaised', 'surfacePressed', 'surfaceSelected'] as const
const content = ['surfaceBubble', 'surfaceCode', 'surfaceTool'] as const
const banners = ['dangerSurface', 'warningSurface'] as const
const control = ['canvas', 'surfaceSubtle', 'surfaceRaised'] as const

// The role pairs and minimum ratios from design 0003 §4.3.
const rules: { foreground: Role; backgrounds: readonly Role[]; minimum: number }[] = [
  { foreground: 'textPrimary', backgrounds: [...chrome, ...content, ...banners], minimum: 4.5 },
  { foreground: 'textSecondary', backgrounds: [...chrome, 'surfaceTool', 'surfaceCode'], minimum: 4.5 },
  { foreground: 'textTertiary', backgrounds: [...chrome, ...content], minimum: 4.5 },
  { foreground: 'textAccent', backgrounds: [...chrome, ...banners], minimum: 4.5 },
  { foreground: 'textAccent', backgrounds: ['surfaceTool'], minimum: 3 },
  { foreground: 'textOnAccent', backgrounds: ['accentFill', 'accentFillPressed'], minimum: 4.5 },
  { foreground: 'dangerText', backgrounds: ['canvas', 'dangerSurface', 'surfaceRaised'], minimum: 4.5 },
  { foreground: 'warningText', backgrounds: ['canvas', 'warningSurface', 'surfaceRaised'], minimum: 4.5 },
  { foreground: 'borderControl', backgrounds: control, minimum: 3 },
  { foreground: 'accentFill', backgrounds: control, minimum: 3 },
  { foreground: 'focusRing', backgrounds: [...chrome, ...content, ...banners], minimum: 3 }
]

describe.each(['light', 'dark'] as const)('%s roles', scheme => {
  const roles = colorRoles[scheme]
  for (const { foreground, backgrounds, minimum } of rules) {
    for (const background of backgrounds) {
      it(`${foreground} on ${background} is at least ${minimum}:1`, () => {
        expect(contrast(roles[foreground], roles[background])).toBeGreaterThanOrEqual(minimum)
      })
    }
  }
})
