// Lifting the message a sheet is about (design 0005 §7.1). The message stays the one the WebView
// draws. The native side owns the whole movement: one animated value, the sheet's own, raises the
// transcript's view and the hole in the scrim together, so neither can lag the other. The document
// only says where the message is, and is never scrolled.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated } from 'react-native'
import { useTheme, type Spotlight } from '../design'
import type { ViewRef } from '../design/focus'
import { liftedBox, liftTravel, measuredIn, type MessageBox, type Room } from './lift'
import type { Message } from './message-actions'
import type { ItemId } from './model'

interface Frame { x: number; y: number; height: number }
interface Held {
  id: ItemId
  kind: Message['kind']
}

/** A box from the WebView is untrusted runtime input. */
const checked = (box: unknown): MessageBox | null => {
  const { x, y, width, height, view } = (box ?? {}) as MessageBox
  return [x, y, width, height, view].every(Number.isFinite) ? { x, y, width, height, view } : null
}

export function useMessageLift(message: Message | undefined) {
  const theme = useTheme()
  const view = useRef<ViewRef>(null)
  const [progress] = useState(() => new Animated.Value(0))
  const [frame, setFrame] = useState<Frame>()
  const [panel, setPanel] = useState<{ top: number; bottom: number }>()
  const [held, setHeld] = useState<Held>()
  /** Where the document last said a message is; null where there is nothing to light. */
  const [said, setSaid] = useState<{ id: ItemId; box: MessageBox | null }>()
  /** The last of those measured in the view as it is now. */
  const [taken, setTaken] = useState<typeof said>()
  /** How far the transcript rises, and for what layout that was worked out. */
  const [rise, setRise] = useState<{ key: string; travel: number }>()

  // Another message is another lift. The last one stays held while its sheet leaves.
  if (message !== undefined && message.id !== held?.id) {
    setHeld({ id: message.id, kind: message.kind })
    setPanel(undefined)
    setRise(undefined)
  }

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
  const place = useCallback((id: ItemId, box: unknown) => setSaid({ id, box: checked(box) }), [])
  const messageLifted = useCallback(async (id: ItemId, box: MessageBox | null) => place(id, box), [place])
  /** Once the sheet has left: the document can follow output again. */
  const release = useCallback(() => {
    setHeld(undefined)
    setSaid(undefined)
    setTaken(undefined)
    setRise(undefined)
  }, [])

  const room: Room | undefined = frame !== undefined && panel !== undefined
    ? {
        height: frame.height,
        above: Math.min(frame.height, panel.top - theme.space.md - frame.y),
        // Under a sheet there is nothing; under a dialog the transcript shows again.
        below: panel.bottom + theme.space.md - frame.y
      }
    : undefined
  // The keyboard leaving resizes the view before the document has laid itself out again.
  if (said !== undefined && said !== taken && frame !== undefined &&
    (said.box === null || measuredIn(said.box, frame.height))) {
    setTaken(said)
  }
  // Undefined until the document has said.
  const box = held && taken?.id === held.id ? taken.box : undefined
  // Worked out once for a sheet and a layout: a reply still streaming grows where it is.
  const key = room && `${held?.id} ${room.height} ${room.above} ${room.below} ${box?.view}`
  if (message !== undefined && room !== undefined && key !== undefined && box && rise?.key !== key) {
    setRise({ key, travel: liftTravel(box, room) })
  }
  const travel = rise?.travel ?? 0

  const lit = frame !== undefined && room !== undefined && box && rise !== undefined
    ? liftedBox(box, room, travel)
    : null
  // Null while it is still being worked out, which holds the sheet back so that nothing is dimmed
  // and then lit.
  const spotlight: Spotlight | null | undefined = lit && frame
    ? {
        x: frame.x + lit.x, y: frame.y + lit.y, width: lit.width, height: lit.height, travel,
        radius: held?.kind === 'user' ? theme.radius.bubble : theme.radius.card
      }
    : box === null || (box !== undefined && rise !== undefined) ? undefined : null

  // Under reduce motion the transcript takes its place at once, both ways, while the scrim fades.
  const { reduceMotion } = theme
  const style = useMemo(() => ({
    flex: 1, minHeight: 0,
    transform: [{
      translateY: progress.interpolate(reduceMotion
        ? { inputRange: [0, 0.01, 1], outputRange: [0, -travel, -travel] }
        : { inputRange: [0, 1], outputRange: [0, -travel] })
    }]
  }), [progress, travel, reduceMotion])

  return {
    view, measure, style, progress, spotlight, placePanel, place, release, messageLifted,
    /** The message the document is to keep still and report on. */
    lifted: held?.id
  }
}
