// Lifting the message a sheet is about (design 0005 §7.1). The message stays the one the WebView
// draws: the native scrim leaves a hole over it. This works out where the sheet leaves room, tells
// the document, and places the hole where the document says the message is.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTheme, type Spotlight } from '../design'
import type { ViewRef } from '../design/focus'
import type { LiftRect, LiftRequest } from './dom/lift'
import type { ItemId } from './model'
import type { Message } from './message-actions'

interface Frame { x: number; y: number; height: number }

export function useMessageLift(message: Message | undefined) {
  const theme = useTheme()
  const view = useRef<ViewRef>(null)
  const [frame, setFrame] = useState<Frame>()
  const [panel, setPanel] = useState<{ top: number; bottom: number }>()
  const [shown, setShown] = useState<{ id: ItemId; rect: LiftRect }>()

  /** For the view around the document, on each of its layouts: the keyboard leaving resizes it. */
  const measure = useCallback(() => {
    view.current?.measureInWindow((x, y, _width, height) => setFrame(current =>
      current?.x === x && current.y === y && current.height === height ? current : { x, y, height }))
  }, [])
  // And as a sheet opens: something above may have moved that view without resizing it.
  const open = message?.id
  useEffect(() => {
    if (open !== undefined) measure()
  }, [open, measure])
  const placePanel = useCallback((top: number, bottom: number) => setPanel({ top, bottom }), [])
  // The sheet's height is not known until it is drawn, and differs from one opening to the next.
  if (message === undefined && (panel !== undefined || shown !== undefined)) {
    setPanel(undefined)
    setShown(undefined)
  }

  const messageLifted = useCallback(async (id: ItemId, rect: LiftRect | null) => {
    // Callbacks from the WebView are untrusted runtime input.
    if (rect === null || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) setShown(undefined)
    else setShown({ id, rect })
  }, [])

  const id = message?.id
  const lift: LiftRequest | undefined = id !== undefined && frame !== undefined && panel !== undefined
    ? {
        id,
        above: Math.min(frame.height, panel.top - theme.space.md - frame.y),
        // Under a sheet there is nothing; under a dialog the transcript shows again.
        below: panel.bottom + theme.space.md - frame.y
      }
    : undefined
  const spotlight: Spotlight | undefined = frame !== undefined && shown !== undefined && shown.id === id
    ? {
        x: frame.x + shown.rect.x, y: frame.y + shown.rect.y, width: shown.rect.width, height: shown.rect.height,
        radius: message?.kind === 'user' ? theme.radius.bubble : theme.radius.card
      }
    : undefined

  return { view, measure, lift, spotlight, placePanel, messageLifted }
}
