// Spike #3 prototype (second run): picks the styling variant at bundle time, so both run on one
// build. EXPO_PUBLIC_XOLO_STYLING=uniwind selects variant B; anything else variant A.
import * as uniwind from '../design-uw/components'
import * as stylesheet from './components-stylesheet'

const b = process.env.EXPO_PUBLIC_XOLO_STYLING === 'uniwind'

export const Screen = b ? uniwind.Screen : stylesheet.Screen
export const IconButton = b ? uniwind.IconButton : stylesheet.IconButton
export const Button = b ? uniwind.Button : stylesheet.Button
export const Composer = b ? uniwind.Composer : stylesheet.Composer
export const SidebarHeader = b ? uniwind.SidebarHeader : stylesheet.SidebarHeader
export const SidebarRow = b ? uniwind.SidebarRow : stylesheet.SidebarRow
export const SectionLabel = b ? uniwind.SectionLabel : stylesheet.SectionLabel
// Not part of the comparison: shared by both variants.
export const { ListRow, TextField, SwitchRow, Banner, Notice } = stylesheet
