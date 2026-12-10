import { useSyncExternalStore } from 'react'
import { fontScaleModule } from '../../modules/font-scale'

function subscribe(listener: () => void): () => void {
  const subscription = fontScaleModule.addListener('fontScaleChanged', listener)
  return () => subscription.remove()
}

export function useFontScale(): number {
  return useSyncExternalStore(subscribe, () => fontScaleModule.getFontScale())
}

export function getScaledLineHeight(lineHeight: number): number {
  return fontScaleModule.getScaledLineHeight(lineHeight)
}
