import { useSyncExternalStore } from 'react'
import { fontScaleModule } from '../../modules/font-scale'

function subscribe(listener: () => void): () => void {
  const subscription = fontScaleModule.addListener('fontScaleChanged', listener)
  return () => subscription.remove()
}

export function useFontScale(): number {
  return useSyncExternalStore(subscribe, () => fontScaleModule.getFontScale())
}

export const getScaledLineHeight: typeof import('./font-scale').getScaledLineHeight = lineHeight => {
  return fontScaleModule.getScaledLineHeight(lineHeight)
}
