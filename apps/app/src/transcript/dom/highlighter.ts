// Shiki, with its default light and dark themes (design 0005 §6.3). Only use-highlighter.ts imports
// this, and dynamically: it is the part that loads after first paint (§5.3).
import { createCodePlugin } from '@streamdown/code'

export const highlighter = createCodePlugin()
