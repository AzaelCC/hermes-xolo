// Desktop: the token variables on the document, for the focus ring and the page's colour scheme.
import './desktop.css'
import type { CssVariables } from './css-variables'

export function applyDocumentTheme(vars: CssVariables, scheme: 'light' | 'dark'): void {
  const root = document.documentElement
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
  root.style.colorScheme = scheme
  root.style.backgroundColor = vars['--xolo-color-canvas'] ?? ''
}
