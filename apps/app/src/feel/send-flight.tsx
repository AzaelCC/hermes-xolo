// THROWAWAY (#193): the typed text travelling from the composer to its bubble. A native copy flies
// over both, in window coordinates, while the document holds its own bubble back; it lands, the
// document shows the bubble under it, and only then does the copy go.
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react'
import { Animated, Easing, StyleSheet, Text, TextInput, View } from 'react-native'
import { useStyles, type Theme } from '../design'
import type { SentBox } from '../transcript/dom/transcript-dom'

const FLY_MS = 250

interface Frame { x: number; y: number; width: number; height: number }
interface Flight {
  text: string
  from: Frame
  root: Frame
  to?: Frame & { id: string }
}

const measure = (view: ComponentRef<typeof View> | ComponentRef<typeof TextInput> | null) =>
  new Promise<Frame | undefined>(resolve => {
    if (!view?.measureInWindow) return resolve(undefined)
    view.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }))
  })

/** `onLanded` runs once per flight, when the document's bubble has taken the copy's place. */
export function useSendFlight(enabled: boolean, onLanded: () => void) {
  const styles = useStyles(makeStyles)
  const root = useRef<ComponentRef<typeof View>>(null)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const transcript = useRef<ComponentRef<typeof View>>(null)
  const [flight, setFlight] = useState<Flight>()
  const [landed, setLanded] = useState<string>()
  const [progress] = useState(() => new Animated.Value(0))

  /** Puts the copy over the typed text; call before the composer is cleared. */
  const start = useCallback(async (text: string): Promise<boolean> => {
    if (!enabled) return false
    const [from, at] = await Promise.all([measure(input.current), measure(root.current)])
    if (!from || !at) return false
    progress.setValue(0)
    setFlight({ text, from, root: at })
    return true
  }, [enabled, progress])

  const sent = useCallback(async (id: string, box: SentBox) => {
    const view = await measure(transcript.current)
    // From the WebView: untrusted numbers.
    if (!view || ![box?.right, box?.bottom, box?.width, box?.height].every(Number.isFinite)) return
    setFlight(current => current && {
      ...current,
      to: {
        id,
        x: view.x + view.width - box.right - box.width,
        y: view.y + view.height - box.bottom - box.height,
        width: box.width,
        height: box.height
      }
    })
  }, [])

  const target = flight?.to?.id
  useEffect(() => {
    if (target === undefined) return
    Animated.timing(progress, {
      toValue: 1, duration: FLY_MS, easing: Easing.bezier(0.2, 0, 0, 1), useNativeDriver: true
    }).start(() => setLanded(target))
  }, [progress, target])

  const revealed = useCallback(async (id: string) => {
    setFlight(current => current?.to?.id === id ? undefined : current)
  }, [])

  // Never left on the screen if the document does not answer.
  const flying = flight !== undefined
  // Landed, or given up: either way the flight is over.
  const wasFlying = useRef(false)
  useEffect(() => {
    if (wasFlying.current && !flying) onLanded()
    wasFlying.current = flying
  }, [flying, onLanded])
  useEffect(() => {
    if (!flying) return
    const timer = setTimeout(() => setFlight(undefined), 1_200)
    return () => clearTimeout(timer)
  }, [flying])

  let overlay = null
  if (flight) {
    const { from, root: origin, to, text } = flight
    // Where the input's text starts, as the bubble's corner: its padding taken off.
    const startX = from.x - 14 - origin.x
    const startY = from.y + 6 - 10 - origin.y
    const place = to
      ? { left: to.x - origin.x, top: to.y - origin.y, width: to.width, minHeight: to.height }
      : { left: startX, top: startY, width: from.width + 28 }
    const move = (distance: number) => to
      ? progress.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] })
      : 0
    overlay = (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Animated.View
          style={[styles.copy, place, {
            transform: [
              { translateX: move(startX - (to ? to.x - origin.x : 0)) },
              { translateY: move(startY - (to ? to.y - origin.y : 0)) }
            ]
          }]}
        >
          <View style={[StyleSheet.absoluteFill, styles.bubble, styles.start]} />
          <Animated.View style={[StyleSheet.absoluteFill, styles.bubble, { opacity: to ? progress : 0 }]} />
          <Text style={styles.text}>{text}</Text>
        </Animated.View>
      </View>
    )
  }
  return { root, input, transcript, start, sent, landed, revealed, overlay }
}

const makeStyles = (t: Theme) => StyleSheet.create({
  copy: { position: 'absolute', paddingHorizontal: 14, paddingVertical: 10 },
  bubble: { borderRadius: t.radius.bubble, backgroundColor: t.colors.surfaceBubble },
  start: { backgroundColor: t.colors.surfaceRaised },
  text: { ...t.type.message, color: t.colors.textPrimary, includeFontPadding: false }
})
