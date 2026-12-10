import './desktop.css'
import { cssVariables } from './css-variables'
import type { Theme } from './theme'

export function applyDocumentTheme(theme: Theme): void {
  const { style } = document.documentElement
  for (const [name, value] of Object.entries(cssVariables(theme))) style.setProperty(name, value)
  style.colorScheme = theme.scheme
}
