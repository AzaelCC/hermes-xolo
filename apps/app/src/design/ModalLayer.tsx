import type { ReactNode } from 'react'
import { Modal } from 'react-native'

export interface ModalLayerProps {
  visible: boolean
  /** The Android back button, and the web's Escape, land here. */
  onRequestClose(): void
  children: ReactNode
}

/**
 * A layer over the whole window that a screen reader and the keyboard stay inside. On a phone it
 * is the system's own modal, which confines VoiceOver and TalkBack to it; the web's version is in
 * `ModalLayer.web.tsx`.
 */
export function ModalLayer({ visible, onRequestClose, children }: ModalLayerProps) {
  return (
    <Modal
      transparent
      animationType="none"
      visible={visible}
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']}
      onRequestClose={onRequestClose}
    >
      {children}
    </Modal>
  )
}
