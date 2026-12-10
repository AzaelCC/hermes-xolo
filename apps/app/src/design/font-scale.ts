import { useWindowDimensions } from 'react-native'

export function useFontScale(): number {
  return useWindowDimensions().fontScale
}

export function getScaledLineHeight(lineHeight: number, fontScale: number): number {
  return lineHeight * fontScale
}
