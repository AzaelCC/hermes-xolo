import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { StyleSheet, View } from 'react-native'
import type { ModalLayerProps } from './ModalLayer'

// The page's open layers, the topmost last. While one is open nothing else on the page can be
// focused, clicked or read: that is what keeps Tab and a screen reader's cursor inside it.
const layers: HTMLElement[] = []
const inerted = new Set<HTMLElement>()

function syncInert(): void {
  const top = layers.at(-1)
  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement)) continue
    if (top && child !== top) {
      if (!child.inert) {
        child.inert = true
        inerted.add(child)
      }
    } else if (inerted.delete(child)) {
      child.inert = false
    }
  }
}

function tabStops(layer: HTMLElement): HTMLElement[] {
  return Array.from(layer.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]'))
    .filter(element => element.tabIndex >= 0 && !('disabled' in element && element.disabled) &&
      element.getClientRects().length > 0)
}

/** Tab leaves the last stop for the first, and Shift+Tab the first for the last. */
function wrapTab(event: KeyboardEvent, layer: HTMLElement): void {
  const stops = tabStops(layer)
  const first = stops[0]
  const last = stops.at(-1)
  if (!first || !last) {
    event.preventDefault()
    layer.focus()
    return
  }
  const { activeElement } = document
  const outside = activeElement === layer || !layer.contains(activeElement)
  if (event.shiftKey && (outside || activeElement === first)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (outside || activeElement === last)) {
    event.preventDefault()
    first.focus()
  }
}

/**
 * The web's layer (design 0003 §6.8, §7.4): a portal on the page, with the rest of the page inert.
 * Focus moves in on open and back to whatever had it on close, Tab stays inside, and one Escape
 * closes the topmost layer only.
 */
export function ModalLayer({ visible, onRequestClose, children }: ModalLayerProps) {
  return visible ? <OpenLayer onRequestClose={onRequestClose}>{children}</OpenLayer> : null
}

function OpenLayer({ onRequestClose, children }: Omit<ModalLayerProps, 'visible'>) {
  const [layer] = useState(() => document.createElement('div'))
  const close = useRef(onRequestClose)
  close.current = onRequestClose

  useLayoutEffect(() => {
    const opener = document.activeElement
    layer.tabIndex = -1
    Object.assign(layer.style, { position: 'fixed', inset: '0', zIndex: '1000', outline: 'none' })
    document.body.appendChild(layer)
    layers.push(layer)
    syncInert()
    ;(tabStops(layer)[0] ?? layer).focus()

    function onKeyDown(event: KeyboardEvent): void {
      if (layers.at(-1) !== layer || event.isComposing) return
      if (event.key === 'Escape') {
        // Nothing underneath sees it: one Escape closes one thing (PRD R60).
        event.preventDefault()
        event.stopPropagation()
        close.current()
      } else if (event.key === 'Tab') {
        wrapTab(event, layer)
      }
    }
    document.addEventListener('keydown', onKeyDown, true)

    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      layers.splice(layers.indexOf(layer), 1)
      layer.remove()
      syncInert()
      // `useReturnFocus` also puts focus back, on the opener the caller names, which is this same
      // control. This one is the web's own guarantee, for a layer whose caller names none.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [layer])

  return createPortal(<View style={StyleSheet.absoluteFill}>{children}</View>, layer)
}
