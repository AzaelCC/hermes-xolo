import { requireNativeModule, type EventSubscription } from 'expo'

interface FontScaleModule {
  getFontScale(): number
  getScaledLineHeight(lineHeight: number): number
  addListener(event: 'fontScaleChanged', listener: () => void): EventSubscription
}

export const fontScaleModule = requireNativeModule<FontScaleModule>('XoloFontScale')
