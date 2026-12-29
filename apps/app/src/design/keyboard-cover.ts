import type { SharedValue } from 'react-native-reanimated'

/** How much of a dock's body the keyboard covers, on a platform where the body is not resized. */
export interface KeyboardCover {
  /** Now, frame by frame. */
  cover: SharedValue<number>
  /** Where the keyboard is going, or has come to rest. */
  height: number
  moving: boolean
}
