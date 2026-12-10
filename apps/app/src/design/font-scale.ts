import { useWindowDimensions } from 'react-native'

export function useFontScale(): number {
  return useWindowDimensions().fontScale
}
