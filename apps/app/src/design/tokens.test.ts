import { describe, expect, it } from 'vitest'
import { contrast } from './contrast'
import { contrastRules } from './contrast-rules'
import { colorRoles } from './tokens'

describe.each(['light', 'dark'] as const)('%s roles', scheme => {
  const roles = colorRoles[scheme]
  for (const { foreground, backgrounds, minimum } of contrastRules) {
    for (const background of backgrounds) {
      it(`${foreground} on ${background} is at least ${minimum}:1`, () => {
        expect(contrast(roles[foreground], roles[background])).toBeGreaterThanOrEqual(minimum)
      })
    }
  }
})
