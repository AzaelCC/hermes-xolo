import { Keyboard } from 'react-native'

/** Longer than a keyboard takes to leave, for a platform that does not say it has. */
const HIDE_WAIT_MS = 500

/** Puts the keyboard away, and resolves once the screen has been laid out without it. */
export function hideKeyboard(): Promise<void> {
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer)
      hidden.remove()
      // Two frames: the views resize, then they are drawn.
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    }
    const hidden = Keyboard.addListener('keyboardDidHide', done)
    const timer = setTimeout(done, HIDE_WAIT_MS)
    Keyboard.dismiss()
  })
}
