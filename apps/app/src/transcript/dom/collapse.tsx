// THROWAWAY (#193): a row's content opening and closing by height, reversible midway.
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { FeelContext } from './feel-context'

const EASE = 'cubic-bezier(0.2, 0, 0, 1)'

export function Collapse({ open, appear = false, instant = false, className = '', children }: {
  open: boolean
  /** Grow in even though this is the first draw. */
  appear?: boolean
  instant?: boolean
  className?: string
  children: ReactNode
}) {
  const { reduce } = useContext(FeelContext)
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  const box = useRef<HTMLDivElement>(null)
  const running = useRef<Animation>(null)
  const drawn = useRef<boolean>(appear ? false : open)

  useLayoutEffect(() => {
    const element = box.current
    if (drawn.current === open) {
      if (!open && !running.current) setMounted(false)
      return
    }
    if (element === null) return
    drawn.current = open
    const from = running.current ? element.getBoundingClientRect().height : open ? 0 : element.scrollHeight
    running.current?.cancel()
    running.current = null
    if (instant || typeof element.animate !== 'function') {
      if (!open) setMounted(false)
      return
    }
    const to = open ? element.scrollHeight : 0
    const animation = reduce
      ? element.animate([{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }], { duration: 100 })
      : element.animate(
          [{ height: `${from}px`, opacity: open ? 0.2 : 1 }, { height: `${to}px`, opacity: open ? 1 : 0 }],
          // Long blocks take a little longer, under 300 ms.
          { duration: Math.min(260, 140 + Math.abs(to - from) / 4), easing: EASE, fill: open ? 'none' : 'forwards' }
        )
    running.current = animation
    animation.onfinish = () => {
      running.current = null
      if (!open) setMounted(false)
    }
  }, [instant, mounted, open, reduce])

  // Today's rows: no wrapper, and nothing left behind on closing.
  if (instant) return open ? <>{children}</> : null
  if (!mounted) return null
  return (
    <div ref={box} className={`${className} overflow-hidden`}>
      {children}
    </div>
  )
}
