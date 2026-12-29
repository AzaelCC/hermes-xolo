import type { ViewStyle } from 'react-native'
import type { Covered } from './keyboard-room'

interface KeyboardRoomProps {
  /** For the view around the document. */
  style: ViewStyle | undefined
  /** For the document; undefined where its view is resized for the keyboard instead. */
  covered: Covered | undefined
  keyboardRoom(room: unknown): Promise<void>
}

const resized: KeyboardRoomProps = { style: undefined, covered: undefined, keyboardRoom: async () => {} }

/** Android's side is in use-keyboard-room.android.ts. */
export function useKeyboardRoom(): KeyboardRoomProps {
  return resized
}
