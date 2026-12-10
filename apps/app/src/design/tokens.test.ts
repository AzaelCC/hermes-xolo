import { describe, expect, it } from 'vitest'
import { contrast } from './contrast'
import { colorRoles, type ColorRoles, type ColorScheme } from './tokens'

type Role = keyof ColorRoles

/** PRD R3: what must meet which ratio on which surfaces. */
const rules: Array<{ fg: Role; on: Role[]; min: number }> = [
  { fg: 'textPrimary', on: ['canvas', 'surfaceSubtle', 'surfaceRaised', 'surfacePressed', 'surfaceSelected'], min: 4.5 },
  { fg: 'textSecondary', on: ['canvas', 'surfaceSubtle', 'surfaceRaised', 'surfacePressed', 'surfaceSelected'], min: 4.5 },
  { fg: 'textTertiary', on: ['canvas', 'surfaceSubtle', 'surfaceRaised', 'surfaceBubble', 'surfaceCode'], min: 4.5 },
  { fg: 'textPrimary', on: ['surfaceBubble', 'surfaceCode', 'surfaceTool'], min: 4.5 },
  { fg: 'textSecondary', on: ['surfaceTool', 'surfaceCode'], min: 4.5 },
  { fg: 'textAccent', on: ['surfaceTool'], min: 3 },
  { fg: 'textAccent', on: ['canvas', 'surfaceSubtle', 'surfaceRaised'], min: 4.5 },
  { fg: 'textOnAccent', on: ['accentFill', 'accentFillPressed'], min: 4.5 },
  { fg: 'dangerText', on: ['canvas', 'dangerSurface', 'surfaceRaised'], min: 4.5 },
  { fg: 'warningText', on: ['canvas', 'warningSurface', 'surfaceRaised'], min: 4.5 },
  { fg: 'borderControl', on: ['canvas', 'surfaceSubtle', 'surfaceRaised'], min: 3 },
  { fg: 'accentFill', on: ['canvas', 'surfaceSubtle', 'surfaceRaised'], min: 3 },
  { fg: 'focusRing', on: ['canvas', 'surfaceSubtle', 'surfaceRaised', 'surfaceSelected'], min: 3 }
]

describe.each(['light', 'dark'] as ColorScheme[])('%s roles', scheme => {
  const roles = colorRoles[scheme]
  for (const { fg, on, min } of rules) {
    for (const bg of on) {
      it(`${fg} on ${bg} is at least ${min}:1`, () => {
        expect(contrast(roles[fg], roles[bg])).toBeGreaterThanOrEqual(min)
      })
    }
  }
})
