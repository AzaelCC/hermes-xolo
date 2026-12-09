// Spike #3 prototype: the theme as CSS custom properties, for the DOM transcript (and the desktop's
// focus ring). The transcript's Tailwind theme reads only these variables, so the tokens in
// tokens.ts are the single source for native screens and the transcript alike.
import { fontFamilies, typeScale } from './tokens'
import type { Theme } from './theme'

const kebab = (name: string): string => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)

export type CssVariables = Record<`--xolo-${string}`, string>

export function cssVariables(theme: Theme): CssVariables {
  const vars: CssVariables = {}
  for (const [role, value] of Object.entries(theme.colors)) vars[`--xolo-color-${kebab(role)}`] = value
  for (const [name, value] of Object.entries(theme.space)) vars[`--xolo-space-${name}`] = `${value / 16}rem`
  for (const [name, value] of Object.entries(theme.radius)) vars[`--xolo-radius-${name}`] = `${value}px`
  for (const [name, style] of Object.entries(typeScale)) {
    vars[`--xolo-text-${kebab(name)}`] = `${style.fontSize / 16}rem`
    vars[`--xolo-leading-${kebab(name)}`] = String(style.lineHeight / style.fontSize)
    vars[`--xolo-weight-${kebab(name)}`] = style.fontWeight
  }
  vars['--xolo-font-text'] = fontFamilies.css.text
  vars['--xolo-font-mono'] = fontFamilies.css.mono
  vars['--xolo-shadow-raised'] = theme.elevation.raised
  vars['--xolo-shadow-overlay'] = theme.elevation.overlay
  vars['--xolo-duration-fast'] = `${theme.motion.fast}ms`
  vars['--xolo-duration-base'] = `${theme.motion.base}ms`
  vars['--xolo-easing'] = theme.motion.easing
  vars['--xolo-reading-width'] = `${theme.layout.readingWidth / 16}rem`
  // The root size carries the system text size into the WebView, which does not follow it itself.
  vars['--xolo-root-size'] = `${16 * theme.fontScale}px`
  return vars
}
