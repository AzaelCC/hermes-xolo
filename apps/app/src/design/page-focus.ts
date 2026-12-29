// What the page stack tells the screen on a page (design 0003 §7, ADR 0015). The native stacks and
// the web say nothing: they look after a screen reader's focus themselves.
import { createContext } from 'react'

/**
 * `covered` while another page is over this one or it is still on its way; `top` once it has arrived
 * there, which is when a screen reader's focus moves to it; `start` for a page that was on top since
 * the app opened, where the screen reader chooses for itself.
 */
export type PageFocus = 'covered' | 'top' | 'start'

export const PageFocusContext = createContext<PageFocus | undefined>(undefined)
