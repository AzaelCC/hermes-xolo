import type { Theme } from './theme'
import { fontFamilies, typeScale } from './tokens'

const kebab = (name: string): string => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)

export type CssVariables = Record<`--xolo-${string}`, string>

export function cssVariables(theme: Theme): CssVariables {
  const vars: CssVariables = {}
  for (const [role, value] of Object.entries(theme.colors)) {
    vars[`--xolo-color-${kebab(role)}`] = value
  }
  for (const [name, value] of Object.entries(theme.radius)) {
    vars[`--xolo-radius-${name}`] = `${value}px`
  }
  for (const [name, style] of Object.entries(typeScale)) {
    vars[`--xolo-text-${kebab(name)}`] = `${style.fontSize / typeScale.body.fontSize}rem`
    vars[`--xolo-leading-${kebab(name)}`] = String(style.lineHeight / style.fontSize)
    vars[`--xolo-weight-${kebab(name)}`] = style.fontWeight
  }
  vars['--xolo-font-text'] = fontFamilies.css.text
  vars['--xolo-font-mono'] = fontFamilies.css.mono
  vars['--xolo-duration-fast'] = `${theme.motion.fast}ms`
  vars['--xolo-duration-quick'] = `${theme.motion.quick}ms`
  vars['--xolo-duration-base'] = `${theme.motion.base}ms`
  vars['--xolo-duration-travel'] = `${theme.motion.travel}ms`
  vars['--xolo-duration-slow'] = `${theme.motion.slow}ms`
  vars['--xolo-easing'] = theme.motion.easing
  vars['--xolo-reading-width'] = `${theme.layout.readingWidth}px`
  return vars
}
